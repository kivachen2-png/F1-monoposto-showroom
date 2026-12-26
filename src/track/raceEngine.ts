import { TeamConfig } from '../data/teams';
import { TEAM_SCANNED_LIVERIES } from '../data/liveryRegistry';
import {
  AiCarState,
  CollisionSparkBurst,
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
    const activeSkin = activeSelections?.[team.id]?.url;
    const libraryFirst = liveriesByTeam?.[team.id]?.[0]?.url;
    const scannedFirst = TEAM_SCANNED_LIVERIES[team.id]?.[0]?.url;
    const resolvedLivery =
      activeSkin !== undefined
        ? activeSkin
        : libraryFirst ?? scannedFirst ?? null;

    // Competitive pace (~258..296 km/h top speed) so player can battle & overtake with slipstream/DRS
    const basePace = 0.86 + Math.random() * 0.13;
    const cornerSkill = 0.84 + Math.random() * 0.16;
    const launchDelayMs = 110 + Math.random() * 290;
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

/**
 * Steps all 11 AI cars with:
 * 1) Launch discipline (restrained 2.6s acceleration + holding staggered starting grid column)
 * 2) Forward radar (6-10m bumper gap + overtake lookahead) & side blind-spot check (overtake if clear, lift/brake if boxed in)
 * 3) 3-pass 2D rectangular OBB (5.42m x 1.95m) collision separation + soft momentum transfer + contact sparks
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
  const avgSegLen = totalLen / n;
  const maxLaneOffset = TRACK_HALF_WIDTH - 2.35; // keep AI cleanly inside glowing track limits
  const maxWallLat = TRACK_WALL_LIMIT - 0.25;

  const playerEffectiveFwdSpeed = playerMoveDir === 1 ? playerTel.speed : 0;

  // ==================== 1. AI RADAR, LANE PLANNING & CAR-FOLLOWING ====================
  for (let i = 0; i < aiCars.length; i++) {
    const ai = aiCars[i];

    // Hold stationary on grid until Lights Out + individual reaction time
    if (!lightsOutFired || now - lightsOutTime < ai.launchDelayMs) {
      ai.speed = 0;
      continue;
    }

    const elapsedLaunchSec = Math.max(0, (now - lightsOutTime - ai.launchDelayMs) / 1000);
    const inLaunchPhase = elapsedLaunchSec < 2.6;
    const gridColumnLane = ai.gridSlot % 2 === 0 ? -3.8 : 3.8;

    const sCurr = samples[ai.sampleIdx];

    // Look ahead along centerline to judge upcoming corner sharpness
    const sNear = samples[(ai.sampleIdx + 5) % n];
    const sFar = samples[(ai.sampleIdx + 18) % n];
    let turnDiff = sFar.heading - sNear.heading;
    while (turnDiff > Math.PI) turnDiff -= Math.PI * 2;
    while (turnDiff < -Math.PI) turnDiff += Math.PI * 2;
    const absTurn = Math.abs(turnDiff);

    let maxCurv = 0;
    for (let k = 4; k <= 16; k += 3) {
      const c = samples[(ai.sampleIdx + k) % n].curvature;
      if (c > maxCurv) maxCurv = c;
    }

    // Base corner/straight target speed
    const straightSpeed = (ai.finished ? 195 : 298) * ai.basePace;
    const cornerPenalty = Math.min(1, Math.max(absTurn / 1.35, maxCurv / 0.28));
    let targetSpeed =
      straightSpeed - cornerPenalty * (straightSpeed - 108 * ai.cornerSkill);

    // Build local radar snapshot of all nearby cars (Player + other 10 AI cars) in AI's local track frame
    const nearby: {
      fwdDist: number; // center-to-center forward meters along local track tangent
      latPos: number;  // lateral position relative to track centerline
      fwdSpeed: number;
    }[] = [];

    const pushIfNearby = (ox: number, oz: number, oFwdSpeed: number) => {
      const dx = ox - ai.x;
      const dz = oz - ai.z;
      if (dx * dx + dz * dz > 42 * 42) return;
      const fwdDist = dx * sCurr.tx + dz * sCurr.tz;
      const latPos = (ox - sCurr.x) * sCurr.nx + (oz - sCurr.z) * sCurr.nz;
      nearby.push({ fwdDist, latPos, fwdSpeed: oFwdSpeed });
    };

    pushIfNearby(playerPose.x, playerPose.z, playerEffectiveFwdSpeed);
    for (let j = 0; j < aiCars.length; j++) {
      if (j === i) continue;
      const other = aiCars[j];
      pushIfNearby(other.x, other.z, other.speed);
    }

    // Check whether a candidate lateral lane is completely free of side-by-side or close-ahead traffic
    const isLaneFree = (candLat: number): boolean => {
      if (Math.abs(candLat) > maxLaneOffset + 0.05) return false;
      for (let k = 0; k < nearby.length; k++) {
        const nb = nearby[k];
        // Longitudinal safety envelope: from 6.2m behind center (rear overlap) to 17.5m ahead center (~12m bumper gap)
        if (nb.fwdDist > -6.2 && nb.fwdDist < 17.5) {
          if (Math.abs(nb.latPos - candLat) < 2.25) {
            return false;
          }
        }
      }
      return true;
    };

    // Detect closest car directly ahead in our current lane (within 1.0m..22m center-to-center => 0..16.6m bumper gap)
    let closestBlocker: { fwdDist: number; latPos: number; fwdSpeed: number } | null = null;
    for (let k = 0; k < nearby.length; k++) {
      const nb = nearby[k];
      if (nb.fwdDist > 1.2 && nb.fwdDist < 22.0 && Math.abs(nb.latPos - ai.lateralOffset) < 2.22) {
        if (!closestBlocker || nb.fwdDist < closestBlocker.fwdDist) {
          closestBlocker = nb;
        }
      }
    }

    let activelyChangingLane = false;

    if (closestBlocker) {
      const bumperGap = closestBlocker.fwdDist - CAR_FULL_LENGTH;
      const isClosingOrClose =
        bumperGap < 10.5 || closestBlocker.fwdSpeed < ai.speed + 12;

      if (isClosingOrClose) {
        // Only allow lane change after the 2.6s disciplined launch hold (unless avoiding a stalled <12 km/h car on grid)
        const canAttemptPass =
          !inLaunchPhase ||
          (closestBlocker.fwdSpeed < 12 && ai.speed > 18 && elapsedLaunchSec > 0.85);

        if (canAttemptPass) {
          const leftCand = Math.max(-maxLaneOffset, closestBlocker.latPos - 3.15);
          const rightCand = Math.min(maxLaneOffset, closestBlocker.latPos + 3.15);
          const leftValid = leftCand <= closestBlocker.latPos - 2.42 && isLaneFree(leftCand);
          const rightValid = rightCand >= closestBlocker.latPos + 2.42 && isLaneFree(rightCand);

          if (leftValid && rightValid) {
            // Choose whichever open side requires smaller lateral swing
            ai.targetLane =
              Math.abs(leftCand - ai.lateralOffset) <= Math.abs(rightCand - ai.lateralOffset)
                ? leftCand
                : rightCand;
            activelyChangingLane = true;
          } else if (leftValid) {
            ai.targetLane = leftCand;
            activelyChangingLane = true;
          } else if (rightValid) {
            ai.targetLane = rightCand;
            activelyChangingLane = true;
          } else {
            // Both sides boxed in -> hold steady in current lane (no blind swerving into side cars!)
            ai.targetLane = ai.lateralOffset;
          }
        } else {
          ai.targetLane = gridColumnLane;
        }

        // CRITICAL ANTI-REAR-END SPEED CONTROL (6-10m bumper gap radar):
        // Whenever our nose still overlaps laterally with the car ahead (<2.08m), actively lift throttle & brake!
        if (Math.abs(closestBlocker.latPos - ai.lateralOffset) < 2.08 && bumperGap < 11.0) {
          const safeGap = 2.8 + (ai.speed / 300) * 5.6; // ~2.8m at low speed -> ~8.4m at 300 km/h
          let followSpeedCap: number;
          if (bumperGap <= 1.8) {
            followSpeedCap = Math.max(0, closestBlocker.fwdSpeed - 15);
          } else if (bumperGap < safeGap) {
            const t = (bumperGap - 1.8) / Math.max(0.5, safeGap - 1.8);
            followSpeedCap = Math.max(0, closestBlocker.fwdSpeed - (1 - t) * 12);
          } else {
            const t = (bumperGap - safeGap) / Math.max(0.5, 11.0 - safeGap);
            followSpeedCap = closestBlocker.fwdSpeed + t * 18;
          }
          targetSpeed = Math.min(targetSpeed, followSpeedCap);
        }
      }
    } else {
      if (inLaunchPhase) {
        // First 2.6s: strictly maintain staggered starting grid column!
        ai.targetLane = gridColumnLane;
      } else {
        // After launch: gently drift toward preferred racing line ONLY if that side is clear
        const preferredLane = ((i % 5) - 2) * 1.45;
        if (isLaneFree(preferredLane)) {
          ai.targetLane += (preferredLane - ai.targetLane) * Math.min(1, dt * 0.42);
        }
      }
    }

    // Restrained launch acceleration in the first 2.6s, normal F1 pace afterwards; responsive braking when following
    if (ai.speed < targetSpeed) {
      const launchScale = inLaunchPhase
        ? 0.56 + 0.44 * (elapsedLaunchSec / 2.6)
        : 1.0;
      const baseAccel =
        ai.speed < 100
          ? 39 * ai.basePace
          : ai.speed < 200
          ? 33 * ai.basePace
          : 17 * ai.basePace;
      ai.speed = Math.min(targetSpeed, ai.speed + baseAccel * launchScale * dt);
    } else {
      const brakeRate = 145 + (ai.speed - targetSpeed) * 2.4;
      ai.speed = Math.max(0, Math.max(targetSpeed, ai.speed - brakeRate * dt));
    }

    // Smooth lateral lane transition (scaled by forward rolling speed so stopped cars nevercrab sideways)
    ai.targetLane = Math.max(-maxLaneOffset, Math.min(maxLaneOffset, ai.targetLane));
    const speedMs = ai.speed / 3.6;
    const maxLatStep = Math.min(5.8, 0.35 + speedMs * 0.28) * dt;
    const rawLatDelta =
      (ai.targetLane - ai.lateralOffset) *
      Math.min(1, dt * (activelyChangingLane ? 3.1 : 1.9));
    const clampedLatDelta = Math.max(-maxLatStep, Math.min(maxLatStep, rawLatDelta));
    ai.lateralOffset += clampedLatDelta;

    // Advance AI along spline
    const prevIdx = ai.sampleIdx;
    const prevTotalProgress = ai.totalProgress;

    const deltaSamples = (speedMs * dt) / Math.max(0.5, avgSegLen);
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
    let hDiff = s1.heading - s0.heading;
    while (hDiff > Math.PI) hDiff -= Math.PI * 2;
    while (hDiff < -Math.PI) hDiff += Math.PI * 2;
    const laneYaw =
      speedMs > 2 ? Math.max(-0.14, Math.min(0.14, -(clampedLatDelta / Math.max(0.01, dt)) / Math.max(8, speedMs) * 0.45)) : 0;
    const targetHeading = s0.heading + hDiff * frac + laneYaw;
    let curDiff = targetHeading - ai.heading;
    while (curDiff > Math.PI) curDiff -= Math.PI * 2;
    while (curDiff < -Math.PI) curDiff += Math.PI * 2;
    ai.heading += curDiff * Math.min(1, dt * 12);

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

  const bodies: SolverBody[] = [
    {
      isPlayer: true,
      aiIdx: -1,
      x: playerPose.x,
      z: playerPose.z,
      startX: playerPose.x,
      startZ: playerPose.z,
      heading: playerPose.heading,
      signedSpeed: playerTel.speed * playerMoveDir,
    },
    ...aiCars.map((ai, idx) => ({
      isPlayer: false,
      aiIdx: idx,
      x: ai.x,
      z: ai.z,
      startX: ai.x,
      startZ: ai.z,
      heading: ai.heading,
      signedSpeed: ai.speed,
    })),
  ];

  const handledPairs = new Set<number>();
  let playerImpactIntensity = 0;
  const sparkBursts: CollisionSparkBurst[] = [];

  // Run 3 iterative relaxation passes so 3-4 cars squeezing together NEVER push one car through another!
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i];
        const b = bodies[j];
        const hit = testCarObbOverlap(a.x, a.z, a.heading, b.x, b.z, b.heading);
        if (!hit) continue;

        const sep = hit.overlap + 0.004;
        // Player yields 46% / AI yields 54% for responsive feel; AI-vs-AI splits 50% / 50%
        const shareA = a.isPlayer ? 0.46 : b.isPlayer ? 0.54 : 0.5;
        const shareB = 1 - shareA;

        a.x += hit.nx * sep * shareA;
        a.z += hit.nz * sep * shareA;
        b.x -= hit.nx * sep * shareB;
        b.z -= hit.nz * sep * shareB;

        // Keep every car inside outer barrier during multi-car squeezes so inner cars yield inward on next pass
        for (const body of [a, b]) {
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
        if (!handledPairs.has(pairKey)) {
          handledPairs.add(pairKey);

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
            // SIDE-BY-SIDE RUB: gentle lateral separation, virtually zero speed loss!
            a.signedSpeed *= 0.996;
            b.signedSpeed *= 0.996;

            // Nudge AI target lanes slightly apart so they run clean side-by-side
            if (!a.isPlayer && !b.isPlayer) {
              const aiA = aiCars[a.aiIdx];
              const aiB = aiCars[b.aiIdx];
              const nudge = 0.26;
              if (aiA.lateralOffset >= aiB.lateralOffset) {
                aiA.targetLane = Math.min(maxLaneOffset, aiA.targetLane + nudge);
                aiB.targetLane = Math.max(-maxLaneOffset, aiB.targetLane - nudge);
              } else {
                aiA.targetLane = Math.max(-maxLaneOffset, aiA.targetLane - nudge);
                aiB.targetLane = Math.min(maxLaneOffset, aiB.targetLane + nudge);
              }
            } else {
              const aiBody = a.isPlayer ? b : a;
              const aiCar = aiCars[aiBody.aiIdx];
              const s = samples[aiCar.sampleIdx];
              const pushSign =
                ((aiBody.x - playerPose.x) * s.nx + (aiBody.z - playerPose.z) * s.nz) >= 0
                  ? 1
                  : -1;
              aiCar.targetLane = Math.max(
                -maxLaneOffset,
                Math.min(maxLaneOffset, aiCar.targetLane + pushSign * 0.35)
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
                lead.signedSpeed = Math.min(335, lead.signedSpeed + Math.min(4.2, deltaV * 0.16));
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
  const pBody = bodies[0];
  playerPose.x = pBody.x;
  playerPose.z = pBody.z;
  playerTel.speed = Math.max(0, Math.abs(pBody.signedSpeed));

  // Write back resolved AI positions, speeds, AND sync spline (totalProgress, sampleIdx, lateralOffset)
  // so AI cars NEVER snap back into a colliding car on the next frame!
  for (let i = 0; i < aiCars.length; i++) {
    const ai = aiCars[i];
    const b = bodies[i + 1];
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
