import * as THREE from 'three';
import { TrackId } from '../types';

export const TRACK_HALF_WIDTH = 12.8; // 25.6m wide (~5x car width) for flowing high-speed racing
export const TRACK_WALL_LIMIT = TRACK_HALF_WIDTH + 3.6; // ~1.8x car-width run-off buffer outside glowing track limits

export interface TrackSample {
  x: number;
  z: number;
  tx: number; // unit forward tangent X
  tz: number; // unit forward tangent Z
  nx: number; // unit right-hand normal X
  nz: number; // unit right-hand normal Z
  lx: number; // left boundary X
  lz: number; // left boundary Z
  rx: number; // right boundary X
  rz: number; // right boundary Z
  heading: number; // atan2(tx, tz)
  curvature: number; // local corner sharpness (rad per sample) for gentle corner-entry assist
}

export interface CircuitGeometryData {
  id: TrackId;
  name: string;
  shortName: string;
  curve: THREE.CatmullRomCurve3;
  samples: TrackSample[];
  startSample: TrackSample;
  totalLength: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
  svgPath: string;
  startSvgX: number;
  startSvgY: number;
  startSvgAngleDeg: number;
  worldToSvg: (x: number, z: number) => { sx: number; sy: number };
}

export const TRACK_LIST: { id: TrackId; name: string; shortName: string }[] = [
  { id: 'practice1', name: '练习圈 1', shortName: '练习圈 1' },
  { id: 'shanghai', name: '上海国际赛车场', shortName: '上海国际赛车场' },
];

/**
 * Compute vivid complementary (hue + 180°) neon hex color from a team's signature accent color.
 */
export function getComplementaryHex(hex: string): string {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const compHue = (hsl.h + 0.5) % 1.0;
  const compSat = Math.max(0.85, hsl.s);
  const compLight = 0.58;
  c.setHSL(compHue, compSat, compLight);
  return `#${c.getHexString()}`;
}

function buildCircuitFromPoints(
  id: TrackId,
  name: string,
  shortName: string,
  controlPts: [number, number][],
  sampleCount = 640
): CircuitGeometryData {
  const curve = new THREE.CatmullRomCurve3(
    controlPts.map(([x, z]) => new THREE.Vector3(x, 0, z)),
    true,
    'centripetal',
    0.5
  );

  const N = sampleCount;
  // 1. Sample raw centerline points from CatmullRomCurve3
  let pts: { x: number; z: number }[] = [];
  for (let i = 0; i < N; i++) {
    const pt = curve.getPointAt(i / N);
    pts.push({ x: pt.x, z: pt.z });
  }

  // 2. Apply 6 rounds of cyclic weighted-average smoothing (0.25 / 0.5 / 0.25)
  // to round off sharp 90° corners & hairpins into smooth sweeping arcs
  const runCyclicSmooth = (input: { x: number; z: number }[], passes: number) => {
    let curr = input;
    for (let p = 0; p < passes; p++) {
      const next: { x: number; z: number }[] = new Array(N);
      for (let i = 0; i < N; i++) {
        const prevPt = curr[(i - 1 + N) % N];
        const currPt = curr[i];
        const nextPt = curr[(i + 1) % N];
        next[i] = {
          x: prevPt.x * 0.25 + currPt.x * 0.5 + nextPt.x * 0.25,
          z: prevPt.z * 0.25 + currPt.z * 0.5 + nextPt.z * 0.25,
        };
      }
      curr = next;
    }
    return curr;
  };

  pts = runCyclicSmooth(pts, 6);

  // 3. Extra targeted local smoothing wherever turning radius is tighter than TRACK_HALF_WIDTH + 4.5m
  // so inner boundary ribbons & outer walls NEVER kink or self-intersect at hairpins (e.g., T1-T4 Snail, T14, T16)
  const minSafeRadius = TRACK_HALF_WIDTH + 4.5;
  for (let iter = 0; iter < 90; iter++) {
    let needsMore = false;
    const nextPts = pts.map((p) => ({ ...p }));
    for (let i = 0; i < N; i++) {
      const prevPt = pts[(i - 1 + N) % N];
      const currPt = pts[i];
      const nextPt = pts[(i + 1) % N];
      const v1x = currPt.x - prevPt.x;
      const v1z = currPt.z - prevPt.z;
      const v2x = nextPt.x - currPt.x;
      const v2z = nextPt.z - currPt.z;
      const l1 = Math.hypot(v1x, v1z) || 1;
      const l2 = Math.hypot(v2x, v2z) || 1;
      const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1z * v2z) / (l1 * l2)));
      const dTheta = Math.acos(dot);
      const avgSeg = (l1 + l2) * 0.5;
      const radius = dTheta > 1e-4 ? avgSeg / dTheta : Infinity;
      if (radius < minSafeRadius) {
        needsMore = true;
        // Smooth a small neighborhood around the tight apex
        for (let k = -2; k <= 2; k++) {
          const idx = (i + k + N) % N;
          const a = pts[(idx - 1 + N) % N];
          const b = pts[idx];
          const c = pts[(idx + 1) % N];
          nextPts[idx] = {
            x: a.x * 0.25 + b.x * 0.5 + c.x * 0.25,
            z: a.z * 0.25 + b.z * 0.5 + c.z * 0.25,
          };
        }
      }
    }
    pts = nextPts;
    if (!needsMore) break;
  }

  // Rebuild smoothed CatmullRomCurve3 from downsampled smoothed centerline
  const curveStep = Math.max(1, Math.floor(N / 120));
  const smoothedCurvePts: THREE.Vector3[] = [];
  for (let i = 0; i < N; i += curveStep) {
    smoothedCurvePts.push(new THREE.Vector3(pts[i].x, 0, pts[i].z));
  }
  const smoothedCurve = new THREE.CatmullRomCurve3(
    smoothedCurvePts,
    true,
    'centripetal',
    0.5
  );

  let totalLength = 0;
  const samples: TrackSample[] = [];

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < N; i++) {
    const prevPt = pts[(i - 1 + N) % N];
    const pt = pts[i];
    const nextPt = pts[(i + 1) % N];
    totalLength += Math.hypot(nextPt.x - pt.x, nextPt.z - pt.z);

    const dx = nextPt.x - prevPt.x;
    const dz = nextPt.z - prevPt.z;
    const len = Math.hypot(dx, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;

    // True right-hand perpendicular on XZ plane (forward x up = (-tz, 0, tx))
    const nx = -tz;
    const nz = tx;

    const lx = pt.x - nx * TRACK_HALF_WIDTH;
    const lz = pt.z - nz * TRACK_HALF_WIDTH;
    const rx = pt.x + nx * TRACK_HALF_WIDTH;
    const rz = pt.z + nz * TRACK_HALF_WIDTH;

    minX = Math.min(minX, lx, rx);
    maxX = Math.max(maxX, lx, rx);
    minZ = Math.min(minZ, lz, rz);
    maxZ = Math.max(maxZ, lz, rz);

    samples.push({
      x: pt.x,
      z: pt.z,
      tx,
      tz,
      nx,
      nz,
      lx,
      lz,
      rx,
      rz,
      heading: Math.atan2(tx, tz),
      curvature: 0,
    });
  }

  for (let i = 0; i < N; i++) {
    const prev = samples[(i - 3 + N) % N];
    const next = samples[(i + 3) % N];
    let diff = next.heading - prev.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    samples[i].curvature = Math.abs(diff);
  }

  // Unified right-handed top-down projection into 0..100 SVG viewBox (+X right, +Z down, -Z up)
  // No axis mirroring: left/right turns in 3D match left/right turns on the 2D minimap 1:1.
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const scale = 80 / Math.max(spanX, spanZ);
  const offsetX = 50 - ((minX + maxX) * 0.5) * scale;
  const offsetY = 50 - ((minZ + maxZ) * 0.5) * scale;

  const worldToSvg = (x: number, z: number) => ({
    sx: x * scale + offsetX,
    sy: z * scale + offsetY,
  });

  const pathParts: string[] = [];
  for (let i = 0; i < N; i += 4) {
    const { sx, sy } = worldToSvg(samples[i].x, samples[i].z);
    pathParts.push(`${i === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`);
  }
  pathParts.push('Z');

  const startSample = samples[0];
  const startSvg = worldToSvg(startSample.x, startSample.z);
  // In SVG (+X right, +Y down = +Z), heading = atan2(tx, tz) maps to clockwise rotation 180 - headingDeg
  const startSvgAngleDeg = 180 - (startSample.heading * 180) / Math.PI;

  return {
    id,
    name,
    shortName,
    curve: smoothedCurve,
    samples,
    startSample,
    totalLength,
    minX,
    maxX,
    minZ,
    maxZ,
    centerX: (minX + maxX) * 0.5,
    centerZ: (minZ + maxZ) * 0.5,
    svgPath: pathParts.join(' '),
    startSvgX: startSvg.sx,
    startSvgY: startSvg.sy,
    startSvgAngleDeg,
    worldToSvg,
  };
}

const S = 2.4;

/**
 * 1. 练习圈 1 (Flowing Grand Prix practice circuit; -Z is forward/up, +X is right)
 */
const PRACTICE_1_POINTS: [number, number][] = [
  [0, 0],
  [0, -68 * S],
  [0, -130 * S],
  [28 * S, -160 * S],
  [76 * S, -154 * S],
  [110 * S, -118 * S],
  [92 * S, -72 * S],
  [126 * S, -26 * S],
  [104 * S, 22 * S],
  [126 * S, 76 * S],
  [108 * S, 130 * S],
  [62 * S, 156 * S],
  [14 * S, 132 * S],
  [-30 * S, 132 * S],
  [-46 * S, 90 * S],
  [-16 * S, 52 * S],
];

/**
 * 2. 上海国际赛车场 (Shanghai International Circuit T1-T16, authentic ~5.451 km full-length scale)
 * Scaled uniformly on X/Z from original 3693.45m spline by ~1.467395x (keeping road width 25.6m unchanged)
 * so smoothed centerline totalLength === 5451.0m.
 * -Z is North/Up, +X is East/Right: Clockwise from Start/Finish -> T1-T4 Snail (right) ->
 * T5-T6 -> T7-T10 -> T11-T13 -> Ultra-Long Back Straight -> T14-T15 Hairpin -> T16
 */
const SHANGHAI_SCALE_FACTOR = 1.46739544;
const SH_S = S * SHANGHAI_SCALE_FACTOR;

const SHANGHAI_POINTS: [number, number][] = [
  [0, 0],                   // START / FINISH on Main Pit Straight
  [14 * SH_S, -58 * SH_S],  // Main straight acceleration toward T1
  [26 * SH_S, -118 * SH_S], // Braking zone into T1
  [34 * SH_S, -162 * SH_S], // T1 wide sweeping right-hand entry (Snail)
  [60 * SH_S, -174 * SH_S], // T1-T2 top crest of Snail
  [76 * SH_S, -152 * SH_S], // T2 tightening right-hander
  [64 * SH_S, -126 * SH_S], // T3 inner snail hairpin
  [46 * SH_S, -140 * SH_S], // T3-T4 snail hook
  [48 * SH_S, -108 * SH_S], // T4 exit turning left onto T5
  [92 * SH_S, -96 * SH_S],  // T5 fast right-hand kink
  [158 * SH_S, -108 * SH_S],// Fast run to T6
  [196 * SH_S, -88 * SH_S], // T6 hairpin apex (top-right arm of "上")
  [186 * SH_S, -54 * SH_S], // T6 exit heading back left
  [122 * SH_S, -60 * SH_S], // Approach into T7-T8
  [78 * SH_S, -42 * SH_S],  // T7-T8 left-hand sweeper
  [86 * SH_S, 4 * SH_S],    // Downward flowing link
  [104 * SH_S, 38 * SH_S],  // T9 sweeping right
  [58 * SH_S, 56 * SH_S],   // T10 tight left-hander
  [68 * SH_S, 94 * SH_S],   // Exit toward T11-T13
  [142 * SH_S, 96 * SH_S],  // Straight into T11
  [178 * SH_S, 96 * SH_S],  // T11 entry
  [190 * SH_S, 72 * SH_S],  // T12 upper hook
  [222 * SH_S, 90 * SH_S],  // T13 banked sweeping right-hander
  [206 * SH_S, 130 * SH_S], // T13 exit onto ultra-long back straight
  [115 * SH_S, 138 * SH_S], // Ultra-long back DRS straight (mid-right)
  [25 * SH_S, 138 * SH_S],  // Ultra-long back DRS straight (mid-left)
  [-65 * SH_S, 150 * SH_S], // Heavy braking into T14
  [-116 * SH_S, 124 * SH_S],// T14-T15 tight hairpin (bottom-left)
  [-86 * SH_S, 108 * SH_S], // T15 exit toward T16
  [-32 * SH_S, 108 * SH_S], // Approach into T16
  [-8 * SH_S, 76 * SH_S],   // T16 final left-hand corner onto main straight
  [-4 * SH_S, 36 * SH_S],   // Final sprint to Start / Finish
];

export const TRACK_CIRCUITS: Record<TrackId, CircuitGeometryData> = {
  practice1: buildCircuitFromPoints('practice1', '练习圈 1', '练习圈 1', PRACTICE_1_POINTS, 640),
  shanghai: buildCircuitFromPoints('shanghai', '上海国际赛车场', '上海国际赛车场', SHANGHAI_POINTS, 1080),
};

/**
 * Strict local progress-window closest-point lookup along the active circuit samples array.
 * Adapts window size proportionally to circuit sample count (~2.4% of lap forward, ~0.65% backward)
 * with NO global brute-force scan — prevents high-speed sample skipping while never snapping across tight loops like Shanghai T1–T4 Snail.
 */
export function findClosestTrackSample(
  samples: TrackSample[],
  x: number,
  z: number,
  currentTrackIdx: number,
  isReversing = false
): { index: number; sample: TrackSample; lateralOffset: number; distSq: number } {
  const n = samples.length;

  let bestIdx = ((currentTrackIdx % n) + n) % n;
  let bestDistSq = Infinity;

  const fwdSpan = Math.min(32, Math.max(20, Math.round(n * 0.024)));
  const backSpan = Math.min(10, Math.max(5, Math.round(n * 0.0065)));
  const minOffset = isReversing ? -fwdSpan : -backSpan;
  const maxOffset = isReversing ? backSpan : fwdSpan;

  for (let offset = minOffset; offset <= maxOffset; offset++) {
    const idx = (((currentTrackIdx + offset) % n) + n) % n;
    const s = samples[idx];
    const dx = x - s.x;
    const dz = z - s.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestIdx = idx;
    }
  }

  const s = samples[bestIdx];
  const lateralOffset = (x - s.x) * s.nx + (z - s.z) * s.nz;
  return { index: bestIdx, sample: s, lateralOffset, distSq: bestDistSq };
}

/**
 * Compute world pose for any staggered 2-column F1 starting grid slot (slot 0 = P1 .. 23 = P24)
 * behind the Start/Finish line along the active circuit using continuous arc-length interpolation
 * so 24 cars never quantize-bunch, overlap, or touch grid lines.
 */
export function getGridSlotPose(
  circuit: CircuitGeometryData,
  slotIndex: number
): {
  x: number;
  z: number;
  heading: number;
  sampleIdx: number;
  initialProgress: number;
  lateralOffset: number;
} {
  const samples = circuit.samples;
  const n = samples.length;
  // Generous 8.4m per staggered slot (= 16.8m center-to-center in same column for 5.42m cars -> >11.3m clear gap)
  const distBack = 6.8 + slotIndex * 8.4;

  let remaining = distBack;
  let currIdx = 0;
  let prevIdx = n - 1;
  let segLen = 1;

  for (let step = 0; step < n; step++) {
    currIdx = (((-step) % n) + n) % n;
    prevIdx = (((currIdx - 1) % n) + n) % n;
    const sCurr = samples[currIdx];
    const sPrev = samples[prevIdx];
    segLen = Math.hypot(sCurr.x - sPrev.x, sCurr.z - sPrev.z) || 1;
    if (remaining <= segLen || step === n - 1) {
      break;
    }
    remaining -= segLen;
  }

  // Position lies `(segLen - remaining) / segLen` forward from prevIdx toward currIdx
  const frac = Math.max(0, Math.min(1, (segLen - remaining) / segLen));
  const s0 = samples[prevIdx];
  const s1 = samples[currIdx];

  const cx = s0.x + (s1.x - s0.x) * frac;
  const cz = s0.z + (s1.z - s0.z) * frac;
  let nx = s0.nx + (s1.nx - s0.nx) * frac;
  let nz = s0.nz + (s1.nz - s0.nz) * frac;
  const nLen = Math.hypot(nx, nz) || 1;
  nx /= nLen;
  nz /= nLen;

  let hDiff = s1.heading - s0.heading;
  while (hDiff > Math.PI) hDiff -= Math.PI * 2;
  while (hDiff < -Math.PI) hDiff += Math.PI * 2;
  const heading = s0.heading + hDiff * frac;

  const exactSamplePos = prevIdx + frac;
  const initialProgress = (exactSamplePos - n) / n;

  // Alternating left (-3.85m) and right (+3.85m) staggered F1 starting grid columns
  const lateralOffset = slotIndex % 2 === 0 ? -3.85 : 3.85;
  return {
    x: cx + nx * lateralOffset,
    z: cz + nz * lateralOffset,
    heading,
    sampleIdx: prevIdx,
    initialProgress,
    lateralOffset,
  };
}
