import {
  clampRating0To10,
  DEFAULT_CAR_SPEED,
  DEFAULT_DRIVER_SKILL,
  deriveDriverShortCode,
  getBuiltinTeamDefaultSpeed,
  TeamConfig,
} from '../data/teams';
import { TEAM_SCANNED_LIVERIES } from '../data/liveryRegistry';
import {
  AiCarState,
  CollisionSparkBurst,
  DriverProfile,
  LiveryItem,
  MAX_RACE_GRID_CARS,
  RaceGridSize,
  RaceLapTarget,
  RaceStandingEntry,
  TeamLiveryState,
  TelemetryState,
  TrackCarPose,
} from '../types';
import {
  CircuitGeometryData,
  getGridSlotPose,
  TRACK_HALF_WIDTH,
  TRACK_WALL_LIMIT,
} from './circuitData';

/**
 * Exact 2D OBB half-extents calibrated to f1_2026.glb (5.395 x 1.900 m) + small safety buffer:
 * Full collision box = 5.42m length x 1.95m width.
 */
const CAR_HALF_LENGTH = 2.71;
const CAR_HALF_WIDTH = 0.975;
const CAR_FULL_LENGTH = CAR_HALF_LENGTH * 2;
const BROADPHASE_DIST_SQ = 5.95 * 5.95;

export interface CarPerformanceProfile {
  carSpeed: number;
  driverSkill: number;
  carNorm: number;
  skillNorm: number;
  /** Non-DRS straight-line top speed (km/h): ~275.0 (0) .. 279.2 (1.5) .. 293.2 (6.5) .. 300.2 (9.0) .. 303.0 (10.0) */
  nonDrsMaxKmh: number;
  /** DRS straight-line top speed bonus (km/h): +26.0 (0) .. +26.8 (1.5) .. +29.3 (6.5) .. +30.5 (9.0) .. +31.0 (10.0) */
  drsBoostKmh: number;
  /** Straight-line top speed with DRS open (km/h): ~301.0 (0) .. 306.0 (1.5) .. 322.5 (6.5) .. 330.7 (9.0) .. 334.0 (10.0) */
  drsMaxKmh: number;
  /** Additional top-speed tow bonus in slipstream (km/h) */
  slipstreamBonusKmh: number;
  /** Longitudinal acceleration multiplier while in slipstream tow */
  slipstreamAccelMul: number;
  /** Bracket acceleration multipliers for 0-100, 100-200, and 200+ km/h */
  accel0To100Scale: number;
  accel100To200Scale: number;
  accel200PlusScale: number;
  /** Corner-exit traction efficiency (0.89 .. 1.00) under combined lateral tyre load */
  exitTraction: number;
  /** Unified lateral G multiplier (0.815 .. 1.000) shared by Player & AI cornering grip */
  gripGScale: number;
  /** Base mechanical lateral grip limit at <=65 km/h (m/s^2) */
  baseLatGripMs2: number;
  /** High-speed aerodynamic downforce lateral grip addition at 270+ km/h (m/s^2) */
  aeroLatGripMs2: number;
  /** Curvature apex speed coefficient (3.41 * sqrt(gripGScale)) calibrated to real-F1 Shanghai 1:30..1:40 */
  cornerApexCoeff: number;
  /** Heavy carbon-ceramic braking deceleration ceiling (m/s^2) */
  brakingDecelMs2: number;
}

/**
 * Single source of truth for F1 car + driver performance shared 1:1 by Player and AI:
 * - `10.0 / 10.0`: ~303.0 / 334.0 km/h (DRS), 0-100 ~2.50s, 0-200 ~5.02s, Shanghai ~1:31.4
 * - `9.0 / 9.0` (McLaren): ~300.2 / 330.7 km/h (DRS), 0-100 ~2.56s, 0-200 ~5.13s, Shanghai ~1:32.2
 * - `6.5 ~ 8.0` (Midfield/Contender): ~293.2..297.4 / 322.5..327.4 km/h, Shanghai ~1:33.1..1:34.5
 * - `1.5 ~ 3.0` (Tractor/Backmarker): ~279.2..283.4 / 306.0..310.9 km/h, Shanghai ~1:37.9..1:39.5
 */
export function getCarPerformance(
  carSpeed: number,
  driverSkill: number,
  paceJitter = 0,
  out?: CarPerformanceProfile
): CarPerformanceProfile {
  const safeCar = clampRating0To10(carSpeed, DEFAULT_CAR_SPEED);
  const safeSkill = clampRating0To10(driverSkill, DEFAULT_DRIVER_SKILL);
  const carNorm = safeCar * 0.1;
  const skillNorm = safeSkill * 0.1;
  const jitterMul = 1 + paceJitter;

  const nonDrsMaxKmh = (275.0 + carNorm * 28.0) * jitterMul;
  const drsBoostKmh = (26.0 + carNorm * 5.0) * jitterMul;
  const drsMaxKmh = nonDrsMaxKmh + drsBoostKmh;
  const slipstreamBonusKmh = 6.0 + skillNorm * 2.5;
  const slipstreamAccelMul = 1.07 + skillNorm * 0.04;

  const accel0To100Scale =
    (0.835 + carNorm * 0.165) * (0.945 + skillNorm * 0.055);
  const accel100To200Scale =
    (0.82 + carNorm * 0.18) * (0.96 + skillNorm * 0.04);
  const accel200PlusScale =
    (0.79 + carNorm * 0.21) * (0.975 + skillNorm * 0.025);

  const exitTraction = 0.89 + carNorm * 0.055 + skillNorm * 0.055;
  const gripGScale = 0.815 + carNorm * 0.125 + skillNorm * 0.06;
  const baseLatGripMs2 = 27.6 * gripGScale;
  const aeroLatGripMs2 = 26.4 * gripGScale;
  const cornerApexCoeff = 3.41 * Math.sqrt(gripGScale);
  const brakingDecelMs2 = 24.0 + carNorm * 2.5 + skillNorm * 3.0;

  if (out) {
    out.carSpeed = safeCar;
    out.driverSkill = safeSkill;
    out.carNorm = carNorm;
    out.skillNorm = skillNorm;
    out.nonDrsMaxKmh = nonDrsMaxKmh;
    out.drsBoostKmh = drsBoostKmh;
    out.drsMaxKmh = drsMaxKmh;
    out.slipstreamBonusKmh = slipstreamBonusKmh;
    out.slipstreamAccelMul = slipstreamAccelMul;
    out.accel0To100Scale = accel0To100Scale;
    out.accel100To200Scale = accel100To200Scale;
    out.accel200PlusScale = accel200PlusScale;
    out.exitTraction = exitTraction;
    out.gripGScale = gripGScale;
    out.baseLatGripMs2 = baseLatGripMs2;
    out.aeroLatGripMs2 = aeroLatGripMs2;
    out.cornerApexCoeff = cornerApexCoeff;
    out.brakingDecelMs2 = brakingDecelMs2;
    return out;
  }

  return {
    carSpeed: safeCar,
    driverSkill: safeSkill,
    carNorm,
    skillNorm,
    nonDrsMaxKmh,
    drsBoostKmh,
    drsMaxKmh,
    slipstreamBonusKmh,
    slipstreamAccelMul,
    accel0To100Scale,
    accel100To200Scale,
    accel200PlusScale,
    exitTraction,
    gripGScale,
    baseLatGripMs2,
    aeroLatGripMs2,
    cornerApexCoeff,
    brakingDecelMs2,
  };
}

/**
 * Shared straight-line longitudinal acceleration (km/h/s) across 0-100, 100-200, and 200+ km/h (with/without DRS).
 */
export function computeCarStraightAccel(
  perf: CarPerformanceProfile,
  speedKmh: number,
  drsActive: boolean
): number {
  if (speedKmh < 100) {
    return (42.2 - (speedKmh / 100) * 3.2) * perf.accel0To100Scale;
  }
  if (speedKmh < 200) {
    return (41.4 - ((speedKmh - 100) / 100) * 3.2) * perf.accel100To200Scale;
  }
  if (drsActive) {
    const highRatio = Math.min(
      1,
      (speedKmh - 200) / Math.max(50, perf.drsMaxKmh - 200)
    );
    return (31.0 - highRatio * 16.5) * perf.accel200PlusScale;
  }
  const highRatio = Math.min(
    1,
    (speedKmh - 200) / Math.max(40, perf.nonDrsMaxKmh - 200)
  );
  return (23.5 - highRatio * 12.5) * perf.accel200PlusScale;
}

/**
 * Shared speed-dependent mechanical + aerodynamic lateral grip ceiling (m/s^2).
 */
export function computeCarLateralGripMs2(
  perf: CarPerformanceProfile,
  speedKmh: number,
  trailBrakeMul = 1
): number {
  const aeroGripProgress = Math.min(1, Math.max(0, (speedKmh - 65) / 205));
  return (
    (perf.baseLatGripMs2 +
      perf.aeroLatGripMs2 * Math.pow(aeroGripProgress, 1.08)) *
    trailBrakeMul
  );
}

/**
 * Shared combined-grip corner-exit traction multiplier under normalized lateral tyre load (0..1).
 */
export function computeCornerExitTractionMul(
  perf: CarPerformanceProfile,
  lateralLoadNorm: number
): number {
  const clampedLoad = Math.min(1, Math.max(0, lateralLoadNorm));
  return 1 - clampedLoad * (1.06 - perf.exitTraction * 0.95);
}

export interface RandomizedGridResult {
  playerGridSlot: number;
  playerDriverShortCode: string;
  playerStartPose: {
    x: number;
    z: number;
    heading: number;
    sampleIdx: number;
    initialProgress: number;
    lateralOffset: number;
  };
  aiCars: AiCarState[];
}

/**
 * Resolves the player's currently selected driver on their active team:
 * 1) Driver explicitly bound to the player's equipped livery;
 * 2) Team's #1 driver (`team.drivers[0]`);
 * 3) Fallback team 3-letter code if team has 0 drivers.
 */
export function resolvePlayerActiveDriver(
  team: TeamConfig,
  teamSelection?: TeamLiveryState,
  teamLibrary?: LiveryItem[]
): { driver: DriverProfile | null; shortCode: string } {
  const drivers = team.drivers;
  if (!Array.isArray(drivers) || drivers.length === 0) {
    return { driver: null, shortCode: team.code };
  }

  let boundDriverId: string | null = teamSelection?.driverId ?? null;
  if (!boundDriverId && teamSelection?.liveryId && teamLibrary) {
    const matched = teamLibrary.find((item) => item.id === teamSelection.liveryId);
    boundDriverId = matched?.driverId ?? null;
  }
  if (!boundDriverId && teamSelection?.url && teamLibrary) {
    const matchedByUrl = teamLibrary.find((item) => item.url === teamSelection.url);
    boundDriverId = matchedByUrl?.driverId ?? null;
  }

  const chosen =
    (boundDriverId ? drivers.find((d) => d.id === boundDriverId) : undefined) ??
    drivers[0];
  return {
    driver: chosen,
    shortCode: deriveDriverShortCode(chosen.name, chosen.shortCode),
  };
}

/**
 * Resolves livery (id/key + URL) for a specific AI driver on a team:
 * 1) Livery in `teamLibrary` whose `driverId` matches `driver.id`;
 * 2) Team's unbound default / currently selected livery or 1st library/scanned livery;
 * 3) `null` (blank primer) if the team has no liveries.
 */
function resolveAiDriverLivery(
  team: TeamConfig,
  driver: DriverProfile | null,
  teamSelection?: TeamLiveryState,
  teamLibrary?: LiveryItem[]
): { liveryKey: string | null; liveryUrl: string | null } {
  const lib = teamLibrary ?? [];
  const scanned = TEAM_SCANNED_LIVERIES[team.id] ?? [];

  // 1. Exact driver-bound livery match
  if (driver) {
    const driverBound = lib.find((item) => item.driverId === driver.id && Boolean(item.url));
    if (driverBound) {
      return {
        liveryKey: driverBound.id || driverBound.url,
        liveryUrl: driverBound.url,
      };
    }
    if (teamSelection?.url && teamSelection.driverId === driver.id) {
      return {
        liveryKey: teamSelection.liveryId || teamSelection.url,
        liveryUrl: teamSelection.url,
      };
    }
  }

  // 2. Unbound team default selection (if not exclusively bound to a different driver)
  if (
    teamSelection?.url &&
    (!teamSelection.driverId || teamSelection.driverId === driver?.id)
  ) {
    return {
      liveryKey: teamSelection.liveryId || teamSelection.url,
      liveryUrl: teamSelection.url,
    };
  }

  // 3. Team's 1st livery in library (preferring generic unbound first, then lib[0])
  const genericFirst = lib.find((item) => !item.driverId && Boolean(item.url));
  if (genericFirst) {
    return {
      liveryKey: genericFirst.id || genericFirst.url,
      liveryUrl: genericFirst.url,
    };
  }
  if (lib[0]?.url) {
    return {
      liveryKey: lib[0].id || lib[0].url,
      liveryUrl: lib[0].url,
    };
  }
  if (scanned[0]?.url) {
    return {
      liveryKey: scanned[0].id || scanned[0].url,
      liveryUrl: scanned[0].url,
    };
  }
  if (teamSelection?.url) {
    return {
      liveryKey: teamSelection.liveryId || teamSelection.url,
      liveryUrl: teamSelection.url,
    };
  }

  return { liveryKey: null, liveryUrl: null };
}

interface AiEntrantSpec {
  team: TeamConfig;
  driver: DriverProfile | null;
  seatTag: string;
}

/**
 * Dynamically builds either a 12-Car or 24-Car starting grid (up to 12 teams, always including player's team):
 * - `12 车` (`gridSize = 12`): up to 12 teams × 1 car each (player + up to 11 rival teams' #1 driver `drivers[0]`).
 * - `24 车` (`gridSize = 24`): up to 12 teams × first 2 drivers each (`drivers[0]` & `drivers[1]`; if a team only has 1 driver, fields 1 car), up to 24 cars staggered randomly.
 */
export function createRandomizedRaceGrid(
  circuit: CircuitGeometryData,
  playerTeamId: string,
  teams: TeamConfig[],
  activeSelections?: Record<string, TeamLiveryState>,
  liveriesByTeam?: Record<string, LiveryItem[]>,
  gridSize: RaceGridSize = 12
): RandomizedGridResult {
  const playerTeam = teams.find((t) => t.id === playerTeamId) ?? teams[0];
  const playerInfo = resolvePlayerActiveDriver(
    playerTeam,
    activeSelections?.[playerTeam.id],
    liveriesByTeam?.[playerTeam.id]
  );

  // Select up to 11 rival teams (max 12 teams total including player's team)
  const maxTeamsInRace = Math.min(MAX_RACE_GRID_CARS, Math.max(1, teams.length));
  const rivalPool = teams.filter((t) => t.id !== playerTeam.id);
  for (let i = rivalPool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rivalPool[i], rivalPool[j]] = [rivalPool[j], rivalPool[i]];
  }
  const selectedRivals = rivalPool.slice(0, Math.max(0, maxTeamsInRace - 1));

  const aiEntrants: AiEntrantSpec[] = [];

  if (gridSize === 24) {
    // Player's team: also field the teammate from the first 2 driver seats (if team has >= 2 drivers)
    if (playerTeam.drivers.length >= 2) {
      const topTwo = playerTeam.drivers.slice(0, 2);
      const teammate =
        topTwo.find((d) => d.id !== playerInfo.driver?.id) ?? topTwo[0];
      if (teammate && teammate.id !== playerInfo.driver?.id) {
        aiEntrants.push({
          team: playerTeam,
          driver: teammate,
          seatTag: teammate.id,
        });
      }
    }

    // Rival teams: each fields up to its first 2 drivers (drivers[0] & drivers[1]; 1 driver -> 1 car)
    for (const team of selectedRivals) {
      if (team.drivers.length === 0) {
        aiEntrants.push({ team, driver: null, seatTag: 'seat0' });
      } else {
        const seats = team.drivers.slice(0, 2);
        seats.forEach((drv, sIdx) => {
          aiEntrants.push({
            team,
            driver: drv,
            seatTag: drv.id || `seat${sIdx}`,
          });
        });
      }
    }
  } else {
    // 12-Car mode: each of the up to 11 rival teams strictly fields its #1 driver (`drivers[0]`)
    for (const team of selectedRivals) {
      const seat1Driver = team.drivers[0] ?? null;
      aiEntrants.push({
        team,
        driver: seat1Driver,
        seatTag: seat1Driver?.id || 'seat0',
      });
    }
  }

  const actualCarCount = 1 + aiEntrants.length;

  // Fisher-Yates shuffle [0 .. actualCarCount - 1]
  const slots = Array.from({ length: actualCarCount }, (_, i) => i);
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }

  const playerGridSlot = slots[0] ?? 0;
  const playerStartPose = getGridSlotPose(circuit, playerGridSlot);

  const aiCars: AiCarState[] = aiEntrants.map((entrant, idx) => {
    const { team, driver: chosenDriver, seatTag } = entrant;
    const gridSlot = slots[idx + 1];
    const p = getGridSlotPose(circuit, gridSlot);
    const teamSel = activeSelections?.[team.id];
    const teamLib = liveriesByTeam?.[team.id];
    const { liveryKey, liveryUrl } = resolveAiDriverLivery(
      team,
      chosenDriver,
      teamSel,
      teamLib
    );

    const carSpeed = clampRating0To10(
      team.carSpeed,
      getBuiltinTeamDefaultSpeed(team.id)
    );
    const driverSkill = clampRating0To10(
      chosenDriver?.driverSkill,
      DEFAULT_DRIVER_SKILL
    );
    const driverShortCode = chosenDriver
      ? deriveDriverShortCode(chosenDriver.name, chosenDriver.shortCode)
      : team.code;

    const skillNorm = driverSkill * 0.1;
    // Subtle race-day micro-form variance (±0.35%) so equal-rated cars still battle organically
    const paceJitter = (Math.random() - 0.5) * 0.007;
    const initPerf = getCarPerformance(carSpeed, driverSkill, paceJitter);
    const basePace = initPerf.nonDrsMaxKmh / 303.0;
    const cornerSkill = Math.sqrt(initPerf.gripGScale);
    // Higher-skill drivers react sharper to FIA Lights Out (~85..150ms at 10 vs ~225..345ms at 0)
    const launchDelayMs =
      225 - skillNorm * 140 + Math.random() * (120 - skillNorm * 55);

    return {
      id: `${team.id}__${seatTag}__${idx}`,
      teamId: team.id,
      code: team.code,
      accentHex: team.accentHex,
      driverId: chosenDriver?.id ?? null,
      liveryKey,
      liveryUrl,
      gridSlot,
      x: p.x,
      z: p.z,
      heading: p.heading,
      speed: 0,
      sampleIdx: p.sampleIdx,
      lapCount: 1,
      totalProgress: p.initialProgress,
      lateralOffset: p.lateralOffset,
      targetLane: p.lateralOffset,
      carSpeed,
      driverSkill,
      driverShortCode,
      overtakeHoldUntil: 0,
      paceJitter,
      basePace,
      cornerSkill,
      launchDelayMs,
      finished: false,
      finishTimeMs: null,
    };
  });

  return {
    playerGridSlot,
    playerDriverShortCode: playerInfo.shortCode,
    playerStartPose,
    aiCars,
  };
}

interface ObbHitResult {
  overlap: number;
  nx: number; // unit separation normal pointing from B -> A
  nz: number;
}

/**
 * 2D Oriented Bounding Box (SAT) overlap test for two 5.42m x 1.95m F1 cars on the XZ plane.
 */
function testCarObbOverlap(
  ax: number,
  az: number,
  aHeading: number,
  bx: number,
  bz: number,
  bHeading: number
): ObbHitResult | null {
  const dx = ax - bx;
  const dz = az - bz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= BROADPHASE_DIST_SQ) return null;

  const afx = Math.sin(aHeading);
  const afz = Math.cos(aHeading);
  const arx = -afz;
  const arz = afx;

  const bfx = Math.sin(bHeading);
  const bfz = Math.cos(bHeading);
  const brx = -bfz;
  const brz = bfx;

  let minOverlap = Infinity;
  let bestUx = 0;
  let bestUz = 1;

  const axes: [number, number][] = [
    [arx, arz],
    [afx, afz],
    [brx, brz],
    [bfx, bfz],
  ];

  for (let k = 0; k < 4; k++) {
    const ux = axes[k][0];
    const uz = axes[k][1];
    const distProj = Math.abs(dx * ux + dz * uz);
    const extA =
      Math.abs(ux * arx + uz * arz) * CAR_HALF_WIDTH +
      Math.abs(ux * afx + uz * afz) * CAR_HALF_LENGTH;
    const extB =
      Math.abs(ux * brx + uz * brz) * CAR_HALF_WIDTH +
      Math.abs(ux * bfx + uz * bfz) * CAR_HALF_LENGTH;
    const overlap = extA + extB - distProj;
    if (overlap <= 0) {
      return null; // Separating axis found -> zero overlap!
    }
    if (overlap < minOverlap) {
      minOverlap = overlap;
      bestUx = ux;
      bestUz = uz;
    }
  }

  // Orient separation normal from B toward A
  const sign = dx * bestUx + dz * bestUz >= 0 ? 1 : -1;
  return {
    overlap: minOverlap,
    nx: bestUx * sign,
    nz: bestUz * sign,
  };
}

export interface RaceStepOutput {
  inSlipstream: boolean;
  playerImpactIntensity: number;
  sparkBursts: CollisionSparkBurst[];
}

interface NearbyCarSlot {
  fwdDist: number; // center-to-center forward meters along local track tangent
  latPos: number;  // lateral position relative to track centerline
  fwdSpeed: number;
}

interface SolverBody {
  isPlayer: boolean;
  aiIdx: number;
  x: number;
  z: number;
  startX: number;
  startZ: number;
  heading: number;
  signedSpeed: number; // km/h (+ forward, - reverse)
}

// Reusable module-level buffers for Safari 60/120fps GC safety (zero per-frame array/Set churn)
const scratchNearby: NearbyCarSlot[] = [];
const scratchBodies: SolverBody[] = [];
const scratchHandledPairs = new Set<number>();
const scratchAiPerf: CarPerformanceProfile = getCarPerformance(
  DEFAULT_CAR_SPEED,
  DEFAULT_DRIVER_SKILL
);

function normalizeAngleRad(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/**
 * Steps all AI cars dynamically driven by `carSpeed (0-10)` + `driverSkill (0-10)`:
 * 1) Hardware pace (`carSpeed`): straight-line top speed (76%..104% of player + automatic straight DRS & slipstream),
 *    power-unit acceleration & corner-exit traction, and aerodynamic cornering grip limit.
 * 2) Driver craft (`driverSkill`): kinematic late-braking curve, apex speed & racing-line precision (vs running wide),
 *    slipstream tucking, committed overtaking maneuvers, 1-move defense & wheel-to-wheel courage (vs early yielding).
 * 3) 3-pass 2D rectangular OBB (5.42m x 1.95m) collision separation + skill-weighted side rub + contact sparks.
 */
export function stepAiCarsAndCollisions(params: {
  dt: number;
  now: number;
  circuit: CircuitGeometryData;
  lightsOutFired: boolean;
  lightsOutTime: number;
  raceTotalLaps: RaceLapTarget;
  playerPose: TrackCarPose;
  playerSampleIdx: number;
  playerLateralOffset: number;
  playerSpeed: number;
  playerMoveDir: 1 | -1;
  playerTel: TelemetryState;
  aiCars: AiCarState[];
}): RaceStepOutput {
  const {
    dt,
    now,
    circuit,
    lightsOutFired,
    lightsOutTime,
    raceTotalLaps,
    playerPose,
    playerSpeed,
    playerMoveDir,
    playerTel,
    aiCars,
  } = params;

  const samples = circuit.samples;
  const n = samples.length;
  const totalLen = circuit.totalLength;
  const avgSegLen = Math.max(0.5, totalLen / n);
  // Each sample's `curvature` measures |heading(i+3) - heading(i-3)| across 6 segments
  const curvArcLen = Math.max(3.0, 6 * avgSegLen);
  const maxLaneOffset = TRACK_HALF_WIDTH - 2.25; // keep AI cleanly inside glowing track limits
  const maxWallLat = TRACK_WALL_LIMIT - 0.25;

  const playerEffectiveFwdSpeed = playerMoveDir === 1 ? playerTel.speed : 0;

  // ==================== 1. AI RADAR, KINEMATIC BRAKING, OVERTAKING & WHEEL-TO-WHEEL ====================
  let nearbyLen = 0;

  for (let i = 0; i < aiCars.length; i++) {
    const ai = aiCars[i];

    // Hold stationary on grid until Lights Out + driver-skill reaction time
    if (!lightsOutFired || now - lightsOutTime < ai.launchDelayMs) {
      ai.speed = 0;
      continue;
    }

    const perf = getCarPerformance(
      ai.carSpeed,
      ai.driverSkill,
      ai.paceJitter,
      scratchAiPerf
    );
    const skillNorm = perf.skillNorm; // 0..1

    const elapsedLaunchSec = Math.max(0, (now - lightsOutTime - ai.launchDelayMs) / 1000);
    const elapsedRaceSec = Math.max(0, (now - lightsOutTime) / 1000);
    const inLaunchPhase = elapsedLaunchSec < 2.35;
    // Smooth Turn-1 & Launch anti-rear-end spacing guard active for the first ~7.5s after Lights Out
    const launchTrafficGuard =
      elapsedRaceSec < 4.5
        ? 1.0
        : Math.max(0, 1 - (elapsedRaceSec - 4.5) / 3.2);
    const gridColumnLane = ai.gridSlot % 2 === 0 ? -3.85 : 3.85;

    const sCurr = samples[ai.sampleIdx];

    // Build local radar snapshot of all nearby cars (Player + rival AI cars) in AI's track frame
    nearbyLen = 0;
    const recordNearby = (ox: number, oz: number, oFwdSpeed: number) => {
      const dx = ox - ai.x;
      const dz = oz - ai.z;
      if (dx * dx + dz * dz > 46 * 46) return;
      const fwdDist = dx * sCurr.tx + dz * sCurr.tz;
      const latPos = (ox - sCurr.x) * sCurr.nx + (oz - sCurr.z) * sCurr.nz;
      let slot = scratchNearby[nearbyLen];
      if (!slot) {
        slot = { fwdDist: 0, latPos: 0, fwdSpeed: 0 };
        scratchNearby[nearbyLen] = slot;
      }
      slot.fwdDist = fwdDist;
      slot.latPos = latPos;
      slot.fwdSpeed = oFwdSpeed;
      nearbyLen++;
    };

    recordNearby(playerPose.x, playerPose.z, playerEffectiveFwdSpeed);
    for (let j = 0; j < aiCars.length; j++) {
      if (j === i) continue;
      const other = aiCars[j];
      recordNearby(other.x, other.z, other.speed);
    }

    // Local curvature (1/R in m^-1) across ~14m..28m ahead to detect straightaways vs cornering load
    const nearStep1 = Math.max(2, Math.round(14 / avgSegLen));
    const nearStep2 = Math.max(4, Math.round(28 / avgSegLen));
    const nearCurvMax = Math.max(
      sCurr.curvature,
      samples[(ai.sampleIdx + nearStep1) % n].curvature,
      samples[(ai.sampleIdx + nearStep2) % n].curvature
    );
    const kappaNear = nearCurvMax / curvArcLen;

    // Unified mechanical + aerodynamic corner speed curve from getCarPerformance (v_apex = cornerApexCoeff * kappa^-0.618)
    // calibrated to real-F1 Shanghai benchmarks (10/10 ~1:31.4, 6.5..8 ~1:33..1:35, 1.5..3 ~1:38..1:39.5)
    const cornerApexCoeff = perf.cornerApexCoeff;
    const cornerAeroExp = 0.618;
    const planBrakeMs2 = perf.brakingDecelMs2;

    const brakeLookaheadSamples = Math.max(30, Math.ceil(220 / avgSegLen));
    let cornerSpeedCap = 420;
    for (let k = 0; k <= brakeLookaheadSamples; k += 1) {
      const c = samples[(ai.sampleIdx + k) % n].curvature;
      const kappa = c / curvArcLen;
      if (kappa > 0.0032) {
        const vApexMs = cornerApexCoeff * Math.pow(kappa, -cornerAeroExp);
        const distAhead = k * avgSegLen;
        const vAllowKmh =
          3.6 * Math.sqrt(vApexMs * vApexMs + 2 * planBrakeMs2 * distAhead);
        if (vAllowKmh < cornerSpeedCap) {
          cornerSpeedCap = vAllowKmh;
        }
      }
    }

    // AI DRS deployment strictly on genuine long straights when >= 205 km/h and clear of upcoming braking zones
    const aiDrsActive =
      !ai.finished &&
      !inLaunchPhase &&
      ai.speed >= 205 &&
      kappaNear < 0.0055 &&
      cornerSpeedCap >= perf.nonDrsMaxKmh + 8;

    // Detect AI slipstream draft behind any car 5m..34m ahead within 2.55m lateral cone
    let aiInSlipstream = false;
    if (!ai.finished && ai.speed > 135) {
      for (let k = 0; k < nearbyLen; k++) {
        const nb = scratchNearby[k];
        if (
          nb.fwdDist > 5.0 &&
          nb.fwdDist < 34.0 &&
          Math.abs(nb.latPos - ai.lateralOffset) < 2.55
        ) {
          aiInSlipstream = true;
          break;
        }
      }
    }

    const slipstreamTopBonus = aiInSlipstream ? perf.slipstreamBonusKmh : 0;
    const finishCooldownRatio = perf.nonDrsMaxKmh / 303.0;
    const straightSpeed = ai.finished
      ? 210 * finishCooldownRatio
      : (aiDrsActive ? perf.drsMaxKmh : perf.nonDrsMaxKmh) + slipstreamTopBonus;

    let targetSpeed = Math.min(straightSpeed, cornerSpeedCap);

    // Dynamic lane-clearance check: high-skill drivers thread tighter overtaking gaps without clipping (car is 5.42x1.95m)
    const rearClearance = -(6.55 - skillNorm * 0.8); // -6.55m .. -5.75m
    const fwdClearance = 19.2 - skillNorm * 5.8;     // 19.2m .. 13.4m
    const latClearance = 2.44 - skillNorm * 0.33;    // 2.44m .. 2.11m

    const isLaneFree = (candLat: number): boolean => {
      if (Math.abs(candLat) > maxLaneOffset + 0.05) return false;
      for (let k = 0; k < nearbyLen; k++) {
        const nb = scratchNearby[k];
        if (nb.fwdDist > rearClearance && nb.fwdDist < fwdClearance) {
          if (Math.abs(nb.latPos - candLat) < latClearance) {
            return false;
          }
        }
      }
      return true;
    };

    // Forward radar: high-skill drivers spot slower cars up to 32m ahead to set up slipstream + late pull-out
    const blockerScanDist = 19.5 + skillNorm * 12.5 + launchTrafficGuard * 4.5;
    const blockerLatCone = 2.22 + launchTrafficGuard * 0.22;
    let closestBlocker: NearbyCarSlot | null = null;
    for (let k = 0; k < nearbyLen; k++) {
      const nb = scratchNearby[k];
      if (
        nb.fwdDist > 1.2 &&
        nb.fwdDist < blockerScanDist &&
        Math.abs(nb.latPos - ai.lateralOffset) < blockerLatCone
      ) {
        if (!closestBlocker || nb.fwdDist < closestBlocker.fwdDist) {
          closestBlocker = nb;
        }
      }
    }

    // Speed-adaptive Pure Pursuit apex lookahead (in physical meters) for inside-apex preference & low-skill wide drift
    const apexLookaheadMeters = 22 + (ai.speed / 3.6) * 0.34;
    const apexLookaheadSteps = Math.max(5, Math.round(apexLookaheadMeters / avgSegLen));
    const signedTurn = normalizeAngleRad(
      samples[(ai.sampleIdx + apexLookaheadSteps) % n].heading - sCurr.heading
    );
    const turnIntensity = Math.min(1, Math.abs(signedTurn) / 0.36);

    let activelyChangingLane = false;

    if (closestBlocker) {
      const bumperGap = closestBlocker.fwdDist - CAR_FULL_LENGTH;
      // High-skill drivers dare to close deep into slipstream (~7.2m gap) before darting out; low-skill gets anxious early (~13.4m)
      const pullOutBumperGap = 13.4 - skillNorm * 6.2;
      const canAttemptPass =
        !inLaunchPhase ||
        (closestBlocker.fwdSpeed < 14 && ai.speed > 18 && elapsedLaunchSec > 0.8);

      if (
        canAttemptPass &&
        bumperGap > pullOutBumperGap &&
        bumperGap < 26.0 &&
        skillNorm >= 0.5 &&
        kappaNear < 0.011 &&
        ai.speed > 148 &&
        now >= ai.overtakeHoldUntil
      ) {
        // SLIPSTREAM TUCK: skilled driver tucks smoothly behind lead car on straight to build tow overspeed
        const towLane = Math.max(
          -maxLaneOffset,
          Math.min(maxLaneOffset, closestBlocker.latPos)
        );
        ai.targetLane += (towLane - ai.targetLane) * Math.min(1, dt * (1.2 + skillNorm * 1.4));
      } else if (
        bumperGap <= pullOutBumperGap ||
        closestBlocker.fwdSpeed < ai.speed + 14
      ) {
        if (canAttemptPass) {
          // Keep committed overtaking lane if already mid-pass and clear
          const holdingCommittedPass =
            now < ai.overtakeHoldUntil &&
            Math.abs(ai.targetLane - closestBlocker.latPos) >= 2.28 &&
            isLaneFree(ai.targetLane);

          if (holdingCommittedPass) {
            activelyChangingLane = true;
          } else {
            const passStep = 3.24 - skillNorm * 0.38; // 2.86m (bold tight pass) .. 3.24m (wide cautious pass)
            const minSideOffset = 2.42 - skillNorm * 0.22;
            const leftCand = Math.max(-maxLaneOffset, closestBlocker.latPos - passStep);
            const rightCand = Math.min(maxLaneOffset, closestBlocker.latPos + passStep);
            const leftValid =
              leftCand <= closestBlocker.latPos - minSideOffset && isLaneFree(leftCand);
            const rightValid =
              rightCand >= closestBlocker.latPos + minSideOffset && isLaneFree(rightCand);

            if (leftValid && rightValid) {
              // High-skill driver dives for the INSIDE line when approaching a corner; otherwise picks shorter swing
              if (skillNorm >= 0.65 && turnIntensity > 0.22) {
                ai.targetLane = signedTurn >= 0 ? rightCand : leftCand;
              } else {
                ai.targetLane =
                  Math.abs(leftCand - ai.lateralOffset) <=
                  Math.abs(rightCand - ai.lateralOffset)
                    ? leftCand
                    : rightCand;
              }
              ai.overtakeHoldUntil = now + 850 + skillNorm * 550;
              activelyChangingLane = true;
            } else if (leftValid) {
              ai.targetLane = leftCand;
              ai.overtakeHoldUntil = now + 850 + skillNorm * 550;
              activelyChangingLane = true;
            } else if (rightValid) {
              ai.targetLane = rightCand;
              ai.overtakeHoldUntil = now + 850 + skillNorm * 550;
              activelyChangingLane = true;
            } else {
              // Boxed in on both flanks -> hold steady in lane without swerving into side traffic
              ai.targetLane = ai.lateralOffset;
            }
          }
        } else if (
          elapsedLaunchSec > 0.85 &&
          bumperGap < 11.5 &&
          ai.speed > closestBlocker.fwdSpeed + 4
        ) {
          // Gentle launch micro-line offset when car ahead starts slower, avoiding Turn-1 accordion rear-ends
          const microStep = 1.65;
          const nudgeLeft = Math.max(-maxLaneOffset, gridColumnLane - microStep);
          const nudgeRight = Math.min(maxLaneOffset, gridColumnLane + microStep);
          if (gridColumnLane < 0 && isLaneFree(nudgeLeft)) {
            ai.targetLane = nudgeLeft;
          } else if (gridColumnLane > 0 && isLaneFree(nudgeRight)) {
            ai.targetLane = nudgeRight;
          } else if (isLaneFree(0)) {
            ai.targetLane = 0;
          } else {
            ai.targetLane = gridColumnLane;
          }
        } else {
          ai.targetLane = gridColumnLane;
        }
      }

      // ANTI-REAR-END SPEED CONTROL (enhanced with early-lap launchTrafficGuard to prevent T1 pile-ups):
      const closingSpeed = Math.max(0, ai.speed - closestBlocker.fwdSpeed);
      const launchGapPad =
        launchTrafficGuard * (2.4 + (closingSpeed / 42) * 3.6);
      const safeGap =
        (4.0 - skillNorm * 2.1) +
        (ai.speed / 300) * (7.2 - skillNorm * 3.7) +
        launchGapPad;
      const checkGap = safeGap + 3.6 + launchTrafficGuard * 2.8;
      const overlapLatLimit = 2.04 + launchTrafficGuard * 0.22;
      if (
        Math.abs(closestBlocker.latPos - ai.lateralOffset) < overlapLatLimit &&
        bumperGap < checkGap
      ) {
        const minCloseGap = 1.95 - skillNorm * 0.55 + launchTrafficGuard * 1.15;
        let followSpeedCap: number;
        if (bumperGap <= minCloseGap) {
          followSpeedCap = Math.max(0, closestBlocker.fwdSpeed - (16 - skillNorm * 5));
        } else if (bumperGap < safeGap) {
          const t = (bumperGap - minCloseGap) / Math.max(0.4, safeGap - minCloseGap);
          followSpeedCap = Math.max(
            0,
            closestBlocker.fwdSpeed - (1 - t) * (13 - skillNorm * 5)
          );
        } else {
          const t = (bumperGap - safeGap) / Math.max(0.5, checkGap - safeGap);
          followSpeedCap = closestBlocker.fwdSpeed + t * (16 + skillNorm * 10);
        }
        targetSpeed = Math.min(targetSpeed, followSpeedCap);
      }
    } else if (inLaunchPhase) {
      // First 2.35s off the grid: maintain disciplined starting grid column
      ai.targetLane = gridColumnLane;
    } else {
      // Check for wheel-to-wheel side-by-side battles OR fast attackers closing in mirrors
      let sideChallenger: NearbyCarSlot | null = null;
      let rearAttacker: NearbyCarSlot | null = null;

      for (let k = 0; k < nearbyLen; k++) {
        const nb = scratchNearby[k];
        const latDiff = Math.abs(nb.latPos - ai.lateralOffset);
        if (nb.fwdDist > -5.8 && nb.fwdDist < 5.8 && latDiff < 3.65) {
          if (
            !sideChallenger ||
            latDiff < Math.abs(sideChallenger.latPos - ai.lateralOffset)
          ) {
            sideChallenger = nb;
          }
        } else if (
          nb.fwdDist <= -6.4 &&
          nb.fwdDist > -20.5 &&
          latDiff < 4.5 &&
          nb.fwdSpeed > ai.speed + 4.5
        ) {
          if (!rearAttacker || nb.fwdDist > rearAttacker.fwdDist) {
            rearAttacker = nb;
          }
        }
      }

      if (sideChallenger) {
        if (skillNorm < 0.48) {
          // LOW-SKILL EARLY YIELD: gives extra lateral room & slightly eases off throttle when challenged wheel-to-wheel
          const awaySign = ai.lateralOffset >= sideChallenger.latPos ? 1 : -1;
          const yieldShift = (0.52 - skillNorm) * 1.45;
          const yieldLane = Math.max(
            -maxLaneOffset,
            Math.min(maxLaneOffset, ai.lateralOffset + awaySign * yieldShift)
          );
          ai.targetLane += (yieldLane - ai.targetLane) * Math.min(1, dt * 2.6);
          targetSpeed *= 1 - (0.5 - skillNorm) * 0.038;
        } else if (skillNorm >= 0.65) {
          // HIGH-SKILL WHEEL-TO-WHEEL HOLD: stands ground firmly on racing line with zero throttle lift!
          ai.overtakeHoldUntil = Math.max(ai.overtakeHoldUntil, now + 360);
        }
      } else if (
        rearAttacker &&
        skillNorm >= 0.65 &&
        kappaNear < 0.014 &&
        now >= ai.overtakeHoldUntil
      ) {
        // PROACTIVE 1-MOVE DEFENSE (strictly BEFORE overlap >= 6.4m ahead): covers inside/attacker line cleanly
        const defendStrength = Math.min(1, (skillNorm - 0.6) * 2.1);
        const insideBias =
          turnIntensity > 0.18 ? (signedTurn >= 0 ? 1.8 : -1.8) : 0;
        const desiredDefend = Math.max(
          -maxLaneOffset,
          Math.min(
            maxLaneOffset,
            ai.lateralOffset +
              (rearAttacker.latPos - ai.lateralOffset) * 0.65 * defendStrength +
              insideBias * 0.35
          )
        );
        if (isLaneFree(desiredDefend)) {
          ai.targetLane = desiredDefend;
          ai.overtakeHoldUntil = now + 750;
          activelyChangingLane = true;
        }
      } else if (now >= ai.overtakeHoldUntil) {
        // FREE-TRACK RACING LINE:
        // High-skill drivers clip inside apexes cleanly; low-skill drivers drift wide under corner load & wander slightly
        const baseSlotLane = ((i % 5) - 2) * 1.15;
        const apexCut = Math.sign(signedTurn) * turnIntensity * skillNorm * 3.3;
        const wideUndersteer =
          -Math.sign(signedTurn) * turnIntensity * (1 - skillNorm) * 3.1;
        const lineWander =
          Math.sin(now * 0.0014 + i * 1.93) * (1 - skillNorm) * 1.15;
        const desiredLine = Math.max(
          -maxLaneOffset,
          Math.min(maxLaneOffset, baseSlotLane + apexCut + wideUndersteer + lineWander)
        );
        if (isLaneFree(desiredLine)) {
          const lineTrackRate = 0.55 + skillNorm * 0.85;
          ai.targetLane += (desiredLine - ai.targetLane) * Math.min(1, dt * lineTrackRate);
        }
      }
    }

    // Unified power-unit acceleration, aero drag decay & combined-grip corner-exit traction via getCarPerformance
    if (ai.speed < targetSpeed) {
      const launchScale = inLaunchPhase
        ? (0.58 + 0.42 * (elapsedLaunchSec / 2.35)) * (0.93 + skillNorm * 0.1)
        : 1.0;
      const cornerLoadRatio = Math.min(
        1,
        Math.max(0, (kappaNear - 0.006) / 0.026)
      );
      const cornerExitTraction = computeCornerExitTractionMul(
        perf,
        cornerLoadRatio
      );
      const slipstreamAccelBoost = aiInSlipstream ? perf.slipstreamAccelMul : 1.0;
      const baseAccel =
        computeCarStraightAccel(perf, ai.speed, aiDrsActive) *
        cornerExitTraction *
        slipstreamAccelBoost;

      ai.speed = Math.min(targetSpeed, ai.speed + baseAccel * launchScale * dt);
    } else {
      // Crisp F1 carbon-ceramic heavy braking matching kinematic braking curve at 150m/100m boards
      const brakeRate =
        planBrakeMs2 * 3.6 * 1.12 +
        (ai.speed - targetSpeed) * (1.8 + skillNorm * 0.6);
      ai.speed = Math.max(0, Math.max(targetSpeed, ai.speed - brakeRate * dt));
    }

    // Smooth lateral lane transition (scaled by rolling speed & driver responsiveness)
    ai.targetLane = Math.max(-maxLaneOffset, Math.min(maxLaneOffset, ai.targetLane));
    const speedMs = ai.speed / 3.6;
    const maxLatStep =
      Math.min(6.6, 0.35 + speedMs * (0.25 + skillNorm * 0.07)) * dt;
    const laneSteerRate = activelyChangingLane
      ? 2.6 + skillNorm * 1.45
      : 1.65 + skillNorm * 0.75;
    const rawLatDelta =
      (ai.targetLane - ai.lateralOffset) * Math.min(1, dt * laneSteerRate);
    const clampedLatDelta = Math.max(-maxLatStep, Math.min(maxLatStep, rawLatDelta));
    ai.lateralOffset += clampedLatDelta;

    // Advance AI along spline
    const prevIdx = ai.sampleIdx;
    const prevTotalProgress = ai.totalProgress;

    const deltaSamples = (speedMs * dt) / avgSegLen;
    const nextProgress = prevTotalProgress + deltaSamples / n;
    ai.totalProgress = nextProgress;

    const wrappedFrac = ((nextProgress % 1) + 1) % 1;
    const exactIdx = wrappedFrac * n;
    const idx0 = Math.floor(exactIdx) % n;
    const idx1 = (idx0 + 1) % n;
    const frac = exactIdx - Math.floor(exactIdx);
    ai.sampleIdx = idx0;

    const s0 = samples[idx0];
    const s1 = samples[idx1];
    const cx = s0.x + (s1.x - s0.x) * frac;
    const cz = s0.z + (s1.z - s0.z) * frac;
    const nx = s0.nx + (s1.nx - s0.nx) * frac;
    const nz = s0.nz + (s1.nz - s0.nz) * frac;

    ai.x = cx + nx * ai.lateralOffset;
    ai.z = cz + nz * ai.lateralOffset;

    // Speed-adaptive Pure Pursuit heading lookahead along spline + target lane so high-speed sweepers track cleanly
    const pursuitLookaheadMeters = 14 + speedMs * 0.28;
    const pursuitExactIdx = (exactIdx + pursuitLookaheadMeters / avgSegLen) % n;
    const pIdx0 = Math.floor(pursuitExactIdx) % n;
    const pIdx1 = (pIdx0 + 1) % n;
    const pFrac = pursuitExactIdx - Math.floor(pursuitExactIdx);
    const ps0 = samples[pIdx0];
    const ps1 = samples[pIdx1];
    const px =
      ps0.x + (ps1.x - ps0.x) * pFrac + (ps0.nx + (ps1.nx - ps0.nx) * pFrac) * ai.targetLane;
    const pz =
      ps0.z + (ps1.z - ps0.z) * pFrac + (ps0.nz + (ps1.nz - ps0.nz) * pFrac) * ai.targetLane;

    const hDiff = normalizeAngleRad(s1.heading - s0.heading);
    const splineHeading = s0.heading + hDiff * frac;
    const pursuitDx = px - ai.x;
    const pursuitDz = pz - ai.z;
    const pursuitHeading =
      pursuitDx * pursuitDx + pursuitDz * pursuitDz > 1.0
        ? Math.atan2(pursuitDx, pursuitDz)
        : splineHeading;
    const pursuitDelta = Math.max(
      -0.22,
      Math.min(0.22, normalizeAngleRad(pursuitHeading - splineHeading))
    );
    const targetHeading = splineHeading + pursuitDelta * 0.55;
    const curDiff = normalizeAngleRad(targetHeading - ai.heading);
    ai.heading += curDiff * Math.min(1, dt * 12.5);

    // Lap counting
    if (prevTotalProgress >= 0 && Math.floor(nextProgress) > Math.floor(prevTotalProgress)) {
      const completedLaps = Math.floor(nextProgress);
      ai.lapCount = Math.min(raceTotalLaps, completedLaps + 1);
      if (!ai.finished && completedLaps >= raceTotalLaps) {
        ai.finished = true;
        ai.finishTimeMs = now - lightsOutTime;
      }
    } else if (prevIdx > n * 0.85 && idx0 < n * 0.15 && prevTotalProgress < 0) {
      ai.lapCount = 1;
    }
  }

  // ==================== 2. 3-PASS RECTANGULAR OBB (5.42m x 1.95m) COLLISION SOLVER ====================
  const bodyCount = 1 + aiCars.length;
  scratchBodies.length = bodyCount;

  let pSlot = scratchBodies[0];
  if (!pSlot) {
    pSlot = {
      isPlayer: true,
      aiIdx: -1,
      x: 0,
      z: 0,
      startX: 0,
      startZ: 0,
      heading: 0,
      signedSpeed: 0,
    };
    scratchBodies[0] = pSlot;
  }
  pSlot.isPlayer = true;
  pSlot.aiIdx = -1;
  pSlot.x = playerPose.x;
  pSlot.z = playerPose.z;
  pSlot.startX = playerPose.x;
  pSlot.startZ = playerPose.z;
  pSlot.heading = playerPose.heading;
  pSlot.signedSpeed = playerTel.speed * playerMoveDir;

  for (let idx = 0; idx < aiCars.length; idx++) {
    const ai = aiCars[idx];
    let slot = scratchBodies[idx + 1];
    if (!slot) {
      slot = {
        isPlayer: false,
        aiIdx: idx,
        x: 0,
        z: 0,
        startX: 0,
        startZ: 0,
        heading: 0,
        signedSpeed: 0,
      };
      scratchBodies[idx + 1] = slot;
    }
    slot.isPlayer = false;
    slot.aiIdx = idx;
    slot.x = ai.x;
    slot.z = ai.z;
    slot.startX = ai.x;
    slot.startZ = ai.z;
    slot.heading = ai.heading;
    slot.signedSpeed = ai.speed;
  }

  scratchHandledPairs.clear();
  let playerImpactIntensity = 0;
  const sparkBursts: CollisionSparkBurst[] = [];

  // Run 3 iterative relaxation passes so 3-4 cars squeezing together NEVER push one car through another!
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < bodyCount; i++) {
      for (let j = i + 1; j < bodyCount; j++) {
        const a = scratchBodies[i];
        const b = scratchBodies[j];
        const hit = testCarObbOverlap(a.x, a.z, a.heading, b.x, b.z, b.heading);
        if (!hit) continue;

        const sep = hit.overlap + 0.004;

        // Skill-weighted separation ratio (strictly shareA + shareB === 1.0 so OBB anti-clipping never degrades):
        // High-skill AI holds firmer wheel-to-wheel (~45% yield vs player); low-skill AI yields easily (~65%)
        let shareA = 0.5;
        if (a.isPlayer) {
          const bSkillNorm = clampRating0To10(aiCars[b.aiIdx].driverSkill, 7) * 0.1;
          const aiYield = 0.65 - bSkillNorm * 0.2; // 0.65 (timid) .. 0.45 (hard defender)
          shareA = 1 - aiYield;
        } else if (b.isPlayer) {
          const aSkillNorm = clampRating0To10(aiCars[a.aiIdx].driverSkill, 7) * 0.1;
          shareA = 0.65 - aSkillNorm * 0.2;
        } else {
          const skillDiff =
            (clampRating0To10(aiCars[a.aiIdx].driverSkill, 7) -
              clampRating0To10(aiCars[b.aiIdx].driverSkill, 7)) *
            0.1;
          shareA = Math.max(0.38, Math.min(0.62, 0.5 - skillDiff * 0.12));
        }
        const shareB = 1 - shareA;

        a.x += hit.nx * sep * shareA;
        a.z += hit.nz * sep * shareA;
        b.x -= hit.nx * sep * shareB;
        b.z -= hit.nz * sep * shareB;

        // Keep every car inside outer barrier during multi-car squeezes so inner cars yield inward on next pass
        for (let m = 0; m < 2; m++) {
          const body = m === 0 ? a : b;
          const sampleIdx = body.isPlayer
            ? params.playerSampleIdx
            : aiCars[body.aiIdx].sampleIdx;
          const s = samples[sampleIdx];
          const lat = (body.x - s.x) * s.nx + (body.z - s.z) * s.nz;
          if (Math.abs(lat) > maxWallLat) {
            const excess = lat - Math.sign(lat) * maxWallLat;
            body.x -= s.nx * excess;
            body.z -= s.nz * excess;
          }
        }

        // Apply velocity response & feedback once per colliding pair per frame
        const pairKey = i * 64 + j;
        if (!scratchHandledPairs.has(pairKey)) {
          scratchHandledPairs.add(pairKey);

          const afx = Math.sin(a.heading);
          const afz = Math.cos(a.heading);
          const bfx = Math.sin(b.heading);
          const bfz = Math.cos(b.heading);

          let avgFx = afx + bfx;
          let avgFz = afz + bfz;
          const avgLen = Math.hypot(avgFx, avgFz);
          if (avgLen > 1e-4) {
            avgFx /= avgLen;
            avgFz /= avgLen;
          } else {
            avgFx = afx;
            avgFz = afz;
          }

          // Distinguish wheel-to-wheel side rubbing vs nose-to-tail rear-end contact
          const longAlign = Math.abs(hit.nx * avgFx + hit.nz * avgFz);
          const relSpeed = Math.abs(a.signedSpeed - b.signedSpeed);
          const maxPairSpeed = Math.max(Math.abs(a.signedSpeed), Math.abs(b.signedSpeed));

          if (longAlign < 0.55) {
            // SIDE-BY-SIDE WHEEL-TO-WHEEL RUB:
            // High-skill AI keeps foot planted & yields minimal lane (~0.10m); low-skill AI backs off & yields wide (~0.52m)
            if (!a.isPlayer && !b.isPlayer) {
              const aiA = aiCars[a.aiIdx];
              const aiB = aiCars[b.aiIdx];
              const sA = clampRating0To10(aiA.driverSkill, 7) * 0.1;
              const sB = clampRating0To10(aiB.driverSkill, 7) * 0.1;
              a.signedSpeed *= 0.991 + sA * 0.0075;
              b.signedSpeed *= 0.991 + sB * 0.0075;
              const nudgeA = 0.42 - sA * 0.28;
              const nudgeB = 0.42 - sB * 0.28;
              if (aiA.lateralOffset >= aiB.lateralOffset) {
                aiA.targetLane = Math.min(maxLaneOffset, aiA.targetLane + nudgeA);
                aiB.targetLane = Math.max(-maxLaneOffset, aiB.targetLane - nudgeB);
              } else {
                aiA.targetLane = Math.max(-maxLaneOffset, aiA.targetLane - nudgeA);
                aiB.targetLane = Math.min(maxLaneOffset, aiB.targetLane + nudgeB);
              }
            } else {
              const playerBody = a.isPlayer ? a : b;
              const aiBody = a.isPlayer ? b : a;
              const aiCar = aiCars[aiBody.aiIdx];
              const aiSkillNorm = clampRating0To10(aiCar.driverSkill, 7) * 0.1;

              playerBody.signedSpeed *= 0.996;
              aiBody.signedSpeed *= 0.989 + aiSkillNorm * 0.0095;

              const s = samples[aiCar.sampleIdx];
              const pushSign =
                (aiBody.x - playerPose.x) * s.nx + (aiBody.z - playerPose.z) * s.nz >= 0
                  ? 1
                  : -1;
              const laneYield = 0.52 - aiSkillNorm * 0.42; // 0.52m (low skill backs off) .. 0.10m (high skill rubs wheels)
              aiCar.targetLane = Math.max(
                -maxLaneOffset,
                Math.min(maxLaneOffset, aiCar.targetLane + pushSign * laneYield)
              );
            }
          } else {
            // FRONT-TO-REAR CONTACT: cap rear car speed to front car speed + gentle forward momentum transfer
            const aAhead = (a.x - b.x) * avgFx + (a.z - b.z) * avgFz >= 0;
            const lead = aAhead ? a : b;
            const trail = aAhead ? b : a;

            if (trail.signedSpeed > lead.signedSpeed) {
              const deltaV = trail.signedSpeed - lead.signedSpeed;
              if (lead.signedSpeed >= 0) {
                lead.signedSpeed = Math.min(355, lead.signedSpeed + Math.min(4.2, deltaV * 0.16));
              }
              trail.signedSpeed = Math.min(
                trail.signedSpeed,
                Math.max(trail.signedSpeed < 0 ? -100 : 0, lead.signedSpeed - 0.6)
              );
            }
          }

          // Contact feedback (muffled thud + ~0.1s camera micro-shake + orange-white contact sparks)
          const impactStrength = Math.min(
            1.0,
            Math.max(0.22, relSpeed / 65 + Math.min(0.45, hit.overlap * 1.4) + maxPairSpeed / 420)
          );

          if ((a.isPlayer || b.isPlayer) && maxPairSpeed > 3) {
            if (impactStrength > playerImpactIntensity) {
              playerImpactIntensity = impactStrength;
            }
          }

          // Emit modest contact sparks for player collisions or nearby visible AI wheel-to-wheel contacts
          const contactX = (a.x + b.x) * 0.5;
          const contactZ = (a.z + b.z) * 0.5;
          const distToPlayerSq =
            (contactX - playerPose.x) * (contactX - playerPose.x) +
            (contactZ - playerPose.z) * (contactZ - playerPose.z);

          if (maxPairSpeed > 18 && distToPlayerSq < 38 * 38 && sparkBursts.length < 4) {
            sparkBursts.push({
              x: contactX,
              y: 0.22,
              z: contactZ,
              dirX: -avgFx,
              dirZ: -avgFz,
              intensity: impactStrength,
            });
          }
        }
      }
    }
  }

  // Write back resolved Player position & speed
  const pBody = scratchBodies[0];
  playerPose.x = pBody.x;
  playerPose.z = pBody.z;
  playerTel.speed = Math.max(0, Math.abs(pBody.signedSpeed));

  // Write back resolved AI positions, speeds, AND sync spline (totalProgress, sampleIdx, lateralOffset)
  // so AI cars NEVER snap back into a colliding car on the next frame!
  for (let i = 0; i < aiCars.length; i++) {
    const ai = aiCars[i];
    const b = scratchBodies[i + 1];
    ai.speed = Math.max(0, b.signedSpeed);

    const movedX = b.x - b.startX;
    const movedZ = b.z - b.startZ;
    if (movedX * movedX + movedZ * movedZ > 1e-6) {
      const s = samples[ai.sampleIdx];
      const dFwd = movedX * s.tx + movedZ * s.tz;
      const dLat = movedX * s.nx + movedZ * s.nz;

      ai.totalProgress += dFwd / totalLen;
      ai.lateralOffset = Math.max(-maxWallLat, Math.min(maxWallLat, ai.lateralOffset + dLat));

      const wrappedFrac = ((ai.totalProgress % 1) + 1) % 1;
      const exactIdx = wrappedFrac * n;
      const idx0 = Math.floor(exactIdx) % n;
      const idx1 = (idx0 + 1) % n;
      const frac = exactIdx - Math.floor(exactIdx);
      ai.sampleIdx = idx0;

      const s0 = samples[idx0];
      const s1 = samples[idx1];
      const cx = s0.x + (s1.x - s0.x) * frac;
      const cz = s0.z + (s1.z - s0.z) * frac;
      const nx = s0.nx + (s1.nx - s0.nx) * frac;
      const nz = s0.nz + (s1.nz - s0.nz) * frac;

      ai.x = cx + nx * ai.lateralOffset;
      ai.z = cz + nz * ai.lateralOffset;
    }
  }

  // ==================== 3. PLAYER SLIPSTREAM DRAFT DETECTION ====================
  let inSlipstream = false;
  if (playerSpeed > 130 && playerMoveDir === 1) {
    const fx = Math.sin(playerPose.heading);
    const fz = Math.cos(playerPose.heading);
    const rx = -fz;
    const rz = fx;
    for (let i = 0; i < aiCars.length; i++) {
      const ai = aiCars[i];
      const dx = ai.x - playerPose.x;
      const dz = ai.z - playerPose.z;
      const forwardDist = dx * fx + dz * fz;
      if (forwardDist > 5.2 && forwardDist < 34.0) {
        const lateralDist = Math.abs(dx * rx + dz * rz);
        if (lateralDist < 2.5) {
          inSlipstream = true;
          break;
        }
      }
    }
  }

  return {
    inSlipstream,
    playerImpactIntensity,
    sparkBursts,
  };
}

/**
 * Computes live P1..P24 race standings sorted by finish time (for finished cars)
 * or continuous totalProgress (for cars still racing), carrying each driver's 3-letter `shortCode`.
 */
export function computeRaceStandings(params: {
  playerTeam: TeamConfig;
  playerDriverShortCode?: string;
  playerPose: TrackCarPose;
  playerTotalProgress: number;
  playerFinished: boolean;
  playerFinishTimeMs: number | null;
  aiCars: AiCarState[];
}): RaceStandingEntry[] {
  const {
    playerTeam,
    playerDriverShortCode,
    playerPose,
    playerTotalProgress,
    playerFinished,
    playerFinishTimeMs,
    aiCars,
  } = params;

  const fallbackPlayerDriver = playerTeam.drivers[0];
  const resolvedPlayerShort =
    playerDriverShortCode ||
    (fallbackPlayerDriver
      ? deriveDriverShortCode(
          fallbackPlayerDriver.name,
          fallbackPlayerDriver.shortCode
        )
      : playerTeam.code);

  type SortableEntry = Omit<RaceStandingEntry, 'position'> & { progress: number };

  const all: SortableEntry[] = [
    {
      id: 'player',
      teamId: playerTeam.id,
      code: playerTeam.code,
      shortCode: resolvedPlayerShort,
      accentHex: playerTeam.accentHex,
      isPlayer: true,
      x: playerPose.x,
      z: playerPose.z,
      heading: playerPose.heading,
      finished: playerFinished,
      finishTimeMs: playerFinishTimeMs,
      progress: playerTotalProgress,
    },
    ...aiCars.map((ai) => ({
      id: ai.id,
      teamId: ai.teamId,
      code: ai.code,
      shortCode: ai.driverShortCode || ai.code,
      accentHex: ai.accentHex,
      isPlayer: false,
      x: ai.x,
      z: ai.z,
      heading: ai.heading,
      finished: ai.finished,
      finishTimeMs: ai.finishTimeMs,
      progress: ai.totalProgress,
    })),
  ];

  all.sort((a, b) => {
    if (a.finished && b.finished) {
      return (a.finishTimeMs ?? 0) - (b.finishTimeMs ?? 0);
    }
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progress - a.progress;
  });

  return all.map((entry, idx) => ({
    id: entry.id,
    position: idx + 1,
    teamId: entry.teamId,
    code: entry.code,
    shortCode: entry.shortCode,
    accentHex: entry.accentHex,
    isPlayer: entry.isPlayer,
    x: entry.x,
    z: entry.z,
    heading: entry.heading,
    finished: entry.finished,
    finishTimeMs: entry.finishTimeMs,
  }));
}
