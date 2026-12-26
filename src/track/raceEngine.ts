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

export interface RandomizedGridResult {
  playerGridSlot: number;
  playerStartPose: {
    x: number;
    z: number;
    heading: number;
    sampleIdx: number;
    lateralOffset: number;
  };
  aiCars: AiCarState[];
}

/**
 * Resolves the active driver for an AI team in Grand Prix mode:
 * 1) Driver explicitly bound to the team's currently selected livery (or first library livery);
 * 2) Seat #1 driver (`team.drivers[0]`);
 * 3) Fallback default rating if the team currently has 0 driver seats configured.
 */
function resolveAiActiveDriver(
  team: TeamConfig,
  teamSelection?: TeamLiveryState,
  teamLibrary?: LiveryItem[]
): DriverProfile | null {
  const drivers = team.drivers;
  if (!Array.isArray(drivers) || drivers.length === 0) return null;

  let boundDriverId: string | null = teamSelection?.driverId ?? null;
  if (!boundDriverId && teamSelection?.liveryId && teamLibrary) {
    const matched = teamLibrary.find((item) => item.id === teamSelection.liveryId);
    boundDriverId = matched?.driverId ?? null;
  }
  if (!boundDriverId && !teamSelection && teamLibrary?.[0]?.driverId) {
    boundDriverId = teamLibrary[0].driverId;
  }

  if (boundDriverId) {
    const bound = drivers.find((d) => d.id === boundDriverId);
    if (bound) return bound;
  }

  // Default to #1 driver (seat index 0)
  return drivers[0];
}

/**
 * Dynamically builds up to MAX_RACE_GRID_CARS (12) starting grid slots:
 * - Always includes the player's active team;
 * - If teams.length >= 12, randomly selects 11 rival teams (12 total cars);
 * - If teams.length < 12, uses all available teams (1..teams.length cars) without out-of-bounds slots.
 */
export function createRandomizedRaceGrid(
  circuit: CircuitGeometryData,
  playerTeamId: string,
  teams: TeamConfig[],
  activeSelections?: Record<string, TeamLiveryState>,
  liveriesByTeam?: Record<string, LiveryItem[]>
): RandomizedGridResult {
  const totalCars = Math.min(MAX_RACE_GRID_CARS, Math.max(1, teams.length));

  // Shuffle rival pool and pick (totalCars - 1) rivals
  const rivalPool = teams.filter((t) => t.id !== playerTeamId);
  for (let i = rivalPool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rivalPool[i], rivalPool[j]] = [rivalPool[j], rivalPool[i]];
  }
  const selectedRivals = rivalPool.slice(0, Math.max(0, totalCars - 1));
  const actualCarCount = 1 + selectedRivals.length;

  // Fisher-Yates shuffle [0 .. actualCarCount - 1]
  const slots = Array.from({ length: actualCarCount }, (_, i) => i);
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }

  const playerGridSlot = slots[0] ?? 0;
  const playerStartPose = getGridSlotPose(circuit, playerGridSlot);
  const n = circuit.samples.length;

  const aiCars: AiCarState[] = selectedRivals.map((team, idx) => {
    const gridSlot = slots[idx + 1];
    const p = getGridSlotPose(circuit, gridSlot);
    const teamSel = activeSelections?.[team.id];
    const teamLib = liveriesByTeam?.[team.id];
    const activeSkin = teamSel?.url;
    const libraryFirst = teamLib?.[0]?.url;
    const scannedFirst = TEAM_SCANNED_LIVERIES[team.id]?.[0]?.url;
    const resolvedLivery =
      activeSkin !== undefined
        ? activeSkin
        : libraryFirst ?? scannedFirst ?? null;

    const carSpeed = clampRating0To10(
      team.carSpeed,
      getBuiltinTeamDefaultSpeed(team.id)
    );
    const chosenDriver = resolveAiActiveDriver(team, teamSel, teamLib);
    const driverSkill = clampRating0To10(
      chosenDriver?.driverSkill,
      DEFAULT_DRIVER_SKILL
    );
    const driverShortCode = chosenDriver
      ? deriveDriverShortCode(chosenDriver.name, chosenDriver.shortCode)
      : team.code;

    const carNorm = carSpeed * 0.1;
    const skillNorm = driverSkill * 0.1;
    // Subtle race-day micro-form variance (±0.6%) so equal-rated cars still battle organically
    const paceJitter = (Math.random() - 0.5) * 0.012;
    const basePace = 0.76 + carNorm * 0.28 + paceJitter;
    const cornerSkill = 0.75 + skillNorm * 0.33;
    // Higher-skill drivers react sharper to FIA Lights Out (~80..145ms at 10 vs ~245..390ms at 0)
    const launchDelayMs =
      245 - skillNorm * 165 + Math.random() * (145 - skillNorm * 80);
    const initialProgress = p.sampleIdx > n * 0.5 ? (p.sampleIdx - n) / n : p.sampleIdx / n;

    return {
      teamId: team.id,
      code: team.code,
      accentHex: team.accentHex,
      liveryUrl: resolvedLivery,
      gridSlot,
      x: p.x,
      z: p.z,
      heading: p.heading,
      speed: 0,
      sampleIdx: p.sampleIdx,
      lapCount: 1,
      totalProgress: initialProgress,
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

  return { playerGridSlot, playerStartPose, aiCars };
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

    const carSpeed = clampRating0To10(ai.carSpeed, DEFAULT_CAR_SPEED);
    const driverSkill = clampRating0To10(ai.driverSkill, DEFAULT_DRIVER_SKILL);
    const carNorm = carSpeed * 0.1; // 0..1
    const skillNorm = driverSkill * 0.1; // 0..1

    const elapsedLaunchSec = Math.max(0, (now - lightsOutTime - ai.launchDelayMs) / 1000);
    const inLaunchPhase = elapsedLaunchSec < 2.35;
    const gridColumnLane = ai.gridSlot % 2 === 0 ? -3.8 : 3.8;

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

    // Hardware straight speed ratio: 0 -> ~76% player pace, 5 -> ~90%, 10 -> ~104%
    const hwSpeedRatio = Math.max(0.74, 0.76 + carNorm * 0.28 + ai.paceJitter);

    // Local curvature (1/R in m^-1) to detect straightaways vs cornering load
    const nearCurvMax = Math.max(
      sCurr.curvature,
      samples[(ai.sampleIdx + 3) % n].curvature,
      samples[(ai.sampleIdx + 6) % n].curvature
    );
    const kappaNear = nearCurvMax / curvArcLen;

    // Aerodynamic + mechanical lateral cornering grip ceiling (m/s^2), calibrated to match player track physics
    const carGripFactor = 0.65 + carNorm * 0.43; // 0.65 .. 1.08
    const driverCornerFactor = 0.75 + skillNorm * 0.33; // 0.75 .. 1.08
    const maxLatAccelMs2 = 120.0 * carGripFactor * driverCornerFactor;

    // Kinematic braking lookahead: higher driverSkill brakes MUCH later & harder into hairpins/90° corners
    const planBrakeMs2 = 12.5 + skillNorm * 11.2; // 12.5 m/s^2 (early cautious) -> 23.7 m/s^2 (late-braking demon)
    let cornerSpeedCap = 420;
    for (let k = 0; k <= 26; k += 2) {
      const c = samples[(ai.sampleIdx + k) % n].curvature;
      const kappa = c / curvArcLen;
      if (kappa > 0.0025) {
        const vApexMs = Math.sqrt(maxLatAccelMs2 / kappa);
        const distAhead = k * avgSegLen;
        const vAllowKmh =
          3.6 * Math.sqrt(vApexMs * vApexMs + 2 * planBrakeMs2 * distAhead);
        if (vAllowKmh < cornerSpeedCap) {
          cornerSpeedCap = vAllowKmh;
        }
      }
    }

    // AI DRS deployment on straights/flat-out kinks when >= 192 km/h and not entering a heavy braking zone
    const prelimNonDrsTop = 301 * hwSpeedRatio;
    const aiDrsActive =
      !ai.finished &&
      !inLaunchPhase &&
      ai.speed >= 192 &&
      kappaNear < 0.0108 &&
      cornerSpeedCap >= prelimNonDrsTop - 10;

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

    const slipstreamTopBonus = aiInSlipstream ? 6.0 + skillNorm * 4.5 : 0;
    const straightSpeed = ai.finished
      ? 210 * hwSpeedRatio
      : (aiDrsActive ? 335 : 301) * hwSpeedRatio + slipstreamTopBonus;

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
    const blockerScanDist = 19.5 + skillNorm * 12.5;
    let closestBlocker: NearbyCarSlot | null = null;
    for (let k = 0; k < nearbyLen; k++) {
      const nb = scratchNearby[k];
      if (
        nb.fwdDist > 1.2 &&
        nb.fwdDist < blockerScanDist &&
        Math.abs(nb.latPos - ai.lateralOffset) < 2.22
      ) {
        if (!closestBlocker || nb.fwdDist < closestBlocker.fwdDist) {
          closestBlocker = nb;
        }
      }
    }

    // Signed upcoming turn direction (+ right turn, - left turn) for inside-apex preference & low-skill wide drift
    const signedTurn = normalizeAngleRad(
      samples[(ai.sampleIdx + 7) % n].heading - sCurr.heading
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
        } else {
          ai.targetLane = gridColumnLane;
        }
      }

      // ANTI-REAR-END SPEED CONTROL (only while nose still overlaps blocker laterally < 2.04m):
      // High-skill drivers pressure closely (~1.9..5.5m gap); low-skill drivers lift off much earlier (~4.0..11.2m)
      const safeGap =
        (4.0 - skillNorm * 2.1) + (ai.speed / 300) * (7.2 - skillNorm * 3.7);
      const checkGap = safeGap + 3.6;
      if (
        Math.abs(closestBlocker.latPos - ai.lateralOffset) < 2.04 &&
        bumperGap < checkGap
      ) {
        const minCloseGap = 1.95 - skillNorm * 0.55; // 1.40m .. 1.95m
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
          targetSpeed *= 1 - (0.5 - skillNorm) * 0.065;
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

    // Power-unit acceleration & corner-exit traction (`carSpeed` + `driverSkill`)
    if (ai.speed < targetSpeed) {
      const launchScale = inLaunchPhase
        ? (0.58 + 0.42 * (elapsedLaunchSec / 2.35)) * (0.9 + skillNorm * 0.16)
        : 1.0;
      const carAccelScale = 0.72 + carNorm * 0.36; // 0.72 .. 1.08
      const driverTractionScale = 0.91 + skillNorm * 0.15; // 0.91 .. 1.06
      // Low-skill drivers hesitate slightly getting back on full throttle while still loaded in a tight corner
      const cornerExitHesitation =
        kappaNear > 0.018 ? 1 - (1 - skillNorm) * 0.18 : 1.0;
      const slipstreamAccelBoost = aiInSlipstream ? 1.09 + skillNorm * 0.06 : 1.0;
      const totalAccelScale =
        carAccelScale *
        driverTractionScale *
        cornerExitHesitation *
        slipstreamAccelBoost;

      const baseAccel =
        ai.speed < 100
          ? 44.0 * totalAccelScale
          : ai.speed < 200
          ? 38.5 * totalAccelScale
          : (aiDrsActive ? 30.5 : 19.5) * totalAccelScale;

      ai.speed = Math.min(targetSpeed, ai.speed + baseAccel * launchScale * dt);
    } else {
      const brakeRate =
        155 + skillNorm * 85 + (ai.speed - targetSpeed) * (2.2 + skillNorm * 0.9);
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

    // Smooth heading interpolation + slight yaw into active lane change
    const hDiff = normalizeAngleRad(s1.heading - s0.heading);
    const laneYaw =
      speedMs > 2
        ? Math.max(
            -0.15,
            Math.min(
              0.15,
              (-(clampedLatDelta / Math.max(0.01, dt)) / Math.max(8, speedMs)) * 0.45
            )
          )
        : 0;
    const targetHeading = s0.heading + hDiff * frac + laneYaw;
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
        const pairKey = i * 32 + j;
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
 * Computes live P1..P12 race standings sorted by finish time (for finished cars)
 * or continuous totalProgress (for cars still racing).
 */
export function computeRaceStandings(params: {
  playerTeam: TeamConfig;
  playerPose: TrackCarPose;
  playerTotalProgress: number;
  playerFinished: boolean;
  playerFinishTimeMs: number | null;
  aiCars: AiCarState[];
}): RaceStandingEntry[] {
  const {
    playerTeam,
    playerPose,
    playerTotalProgress,
    playerFinished,
    playerFinishTimeMs,
    aiCars,
  } = params;

  type SortableEntry = Omit<RaceStandingEntry, 'position'> & { progress: number };

  const all: SortableEntry[] = [
    {
      teamId: playerTeam.id,
      code: playerTeam.code,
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
      teamId: ai.teamId,
      code: ai.code,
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
    position: idx + 1,
    teamId: entry.teamId,
    code: entry.code,
    accentHex: entry.accentHex,
    isPlayer: entry.isPlayer,
    x: entry.x,
    z: entry.z,
    heading: entry.heading,
    finished: entry.finished,
    finishTimeMs: entry.finishTimeMs,
  }));
}
