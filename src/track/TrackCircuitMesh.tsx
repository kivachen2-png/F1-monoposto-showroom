import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { TrackCarPose, TrackId, TrackSessionMode } from '../types';
import {
  CircuitGeometryData,
  TRACK_CIRCUITS,
  TrackSample,
  getComplementaryHex,
  getGridSlotPose,
  TRACK_HALF_WIDTH,
  TRACK_WALL_LIMIT,
} from './circuitData';

interface TrackCircuitMeshProps {
  trackId: TrackId;
  sessionMode: TrackSessionMode;
  gridCarCount?: number; // 12 or 24 (actual spawned grid slots in race mode)
  teamAccentHex: string;
  startLightsLit: number; // 0..5 physical red lights on 3D Starting Gantry
  trackPoseRef: React.MutableRefObject<TrackCarPose>;
}

/**
 * Build a flat closed glowing ribbon BufferGeometry along either the left or right track boundary.
 */
function buildBoundaryRibbonGeometry(
  samples: TrackSample[],
  side: 'left' | 'right',
  ribbonWidth = 0.28,
  y = 0.022
): THREE.BufferGeometry {
  const n = samples.length;
  const hw = ribbonWidth * 0.5;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const cx = side === 'left' ? s.lx : s.rx;
    const cz = side === 'left' ? s.lz : s.rz;
    positions.push(cx - s.nx * hw, y, cz - s.nz * hw);
    positions.push(cx + s.nx * hw, y, cz + s.nz * hw);
  }

  for (let i = 0; i < n; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a vertical closed barrier wall BufferGeometry along the exact outer air-wall limit,
 * with arc-length U coordinates increasing strictly in the forward driving direction
 * so repeated directional chevron textures always point forward on both left and right walls.
 */
function buildBarrierWallGeometry(
  samples: TrackSample[],
  side: 'left' | 'right',
  yBottom: number,
  yTop: number,
  uTileLength = 22
): THREE.BufferGeometry {
  const n = samples.length;
  const sign = side === 'left' ? -1 : 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  let accumDist = 0;
  let prevX = 0;
  let prevZ = 0;

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const wx = s.x + s.nx * sign * TRACK_WALL_LIMIT;
    const wz = s.z + s.nz * sign * TRACK_WALL_LIMIT;
    if (i > 0) {
      accumDist += Math.hypot(wx - prevX, wz - prevZ);
    }
    prevX = wx;
    prevZ = wz;

    const u = accumDist / uTileLength;
    positions.push(wx, yBottom, wz);
    positions.push(wx, yTop, wz);
    uvs.push(u, 0);
    uvs.push(u, 1);
  }

  for (let i = 0; i < n; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Procedural Canvas 2D transparent texture with crisp white racing directional chevrons (>>>)
 * positioned in the lower-mid sightline band of the 4.5m stadium fence.
 */
function createBarrierChevronTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, w, h);

    const cy = h * 0.63;
    const halfH = h * 0.145;
    const chevronW = 54;
    const strokeW = 15;

    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';

    const centers = [180, 266, 352];
    centers.forEach((cx, idx) => {
      const alpha = idx === 2 ? 0.96 : idx === 1 ? 0.78 : 0.56;
      ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
      ctx.lineWidth = strokeW;
      ctx.beginPath();
      ctx.moveTo(cx - chevronW * 0.45, cy - halfH);
      ctx.lineTo(cx + chevronW * 0.55, cy);
      ctx.lineTo(cx - chevronW * 0.45, cy + halfH);
      ctx.stroke();
    });
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Lightweight 192x256 procedural CanvasTexture for 150m / 100m / 50m F1 Brake Marker Boards:
 * Matte obsidian-black background, crisp white digits, and subtle fine neon/white border.
 */
function createBrakeMarkerTexture(
  label: '150' | '100' | '50',
  accentHex: string
): THREE.CanvasTexture {
  const w = 192;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Matte dark charcoal-obsidian face
    ctx.fillStyle = '#080b11';
    ctx.fillRect(0, 0, w, h);

    // Outer thin crisp border
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.lineWidth = 4;
    ctx.strokeRect(7, 7, w - 14, h - 14);

    // Subtle top & bottom neon trim bars matching track boundary glow
    ctx.fillStyle = accentHex;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(14, 14, w - 28, 7);
    ctx.fillRect(14, h - 21, w - 28, 7);
    ctx.globalAlpha = 1.0;

    // Bold high-contrast FIA distance digits
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fontSize = label.length === 3 ? 76 : 86;
    ctx.font = `900 ${fontSize}px "Orbitron", "Arial Black", system-ui, sans-serif`;
    ctx.fillText(label, w * 0.5, h * 0.48);

    // Subtle "M" distance unit tag below
    ctx.fillStyle = 'rgba(203, 213, 225, 0.65)';
    ctx.font = '700 22px "Orbitron", system-ui, sans-serif';
    ctx.fillText('M', w * 0.5, h * 0.76);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  tex.needsUpdate = true;
  return tex;
}

interface InterpolatedArcPoint {
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  heading: number;
  signedKappa: number;
}

function createInstancedFromMatrices(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  matrices: THREE.Matrix4[],
  colors?: THREE.Color[]
): THREE.InstancedMesh | null {
  if (matrices.length === 0) return null;
  const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  for (let i = 0; i < matrices.length; i++) {
    mesh.setMatrixAt(i, matrices[i]);
    if (colors && colors[i]) {
      mesh.setColorAt(i, colors[i]);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) {
    mesh.instanceColor.needsUpdate = true;
  }
  return mesh;
}

/**
 * Procedurally builds all dark-neon circuit reference objects as batched InstancedMeshes
 * (zero castShadow, shared geometries/materials, full .dispose() lifecycle):
 * 1) Apex red-and-white low-profile Curbs (1 InstancedMesh with per-instance color)
 * 2) 150m / 100m / 50m outer Brake Marker Boards + dark carbon stanchions/backs (4 InstancedMeshes)
 * 3) Main-straight minimalist stepped dark Grandstand silhouettes + cool/neon LED trim (2 InstancedMeshes)
 * 4) Long-straight slender light poles + cool-white speed-flow filaments (2 InstancedMeshes)
 */
function buildDarkNeonReferenceBundle(
  circuit: CircuitGeometryData,
  lineHex: string
): { group: THREE.Group; dispose: () => void } {
  const group = new THREE.Group();
  group.name = 'f1-dark-neon-track-references';

  const samples = circuit.samples;
  const n = samples.length;

  // 1. Cumulative arc length & smoothed signed curvature (+ = right turn, - = left turn)
  const cumArc = new Float64Array(n + 1);
  cumArc[0] = 0;
  for (let i = 0; i < n; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % n];
    cumArc[i + 1] = cumArc[i] + Math.hypot(b.x - a.x, b.z - a.z);
  }
  const totalArc = Math.max(1, cumArc[n]);

  const wrapArc = (arc: number) => ((arc % totalArc) + totalArc) % totalArc;
  const circularArcDist = (a: number, b: number) => {
    const d = Math.abs(wrapArc(a) - wrapArc(b));
    return Math.min(d, totalArc - d);
  };

  const rawKappa = new Float64Array(n);
  const windowStep = 4;
  for (let i = 0; i < n; i++) {
    const iPrev = (i - windowStep + n) % n;
    const iNext = (i + windowStep) % n;
    const sPrev = samples[iPrev];
    const sCurr = samples[i];
    const sNext = samples[iNext];
    let span = cumArc[iNext] - cumArc[iPrev];
    if (span <= 0) span += totalArc;
    // Differential tangent projection onto right-hand normal: + = turning right, - = turning left
    const turnDotRight =
      (sNext.tx - sPrev.tx) * sCurr.nx + (sNext.tz - sPrev.tz) * sCurr.nz;
    rawKappa[i] = turnDotRight / Math.max(1, span);
  }

  let signedKappa = rawKappa;
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      next[i] =
        signedKappa[(i - 1 + n) % n] * 0.25 +
        signedKappa[i] * 0.5 +
        signedKappa[(i + 1) % n] * 0.25;
    }
    signedKappa = next;
  }

  const sampleAtArc = (arc: number): InterpolatedArcPoint => {
    const w = wrapArc(arc);
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cumArc[mid] <= w) lo = mid;
      else hi = mid - 1;
    }
    const i0 = lo;
    const i1 = (i0 + 1) % n;
    const segStart = cumArc[i0];
    const segLen = Math.max(1e-4, cumArc[i0 + 1] - segStart);
    const t = Math.max(0, Math.min(1, (w - segStart) / segLen));
    const s0 = samples[i0];
    const s1 = samples[i1];

    let tx = s0.tx + (s1.tx - s0.tx) * t;
    let tz = s0.tz + (s1.tz - s0.tz) * t;
    const tLen = Math.hypot(tx, tz) || 1;
    tx /= tLen;
    tz /= tLen;
    const nx = -tz;
    const nz = tx;

    return {
      x: s0.x + (s1.x - s0.x) * t,
      z: s0.z + (s1.z - s0.z) * t,
      tx,
      tz,
      nx,
      nz,
      heading: Math.atan2(tx, tz),
      signedKappa: signedKappa[i0] + (signedKappa[i1] - signedKappa[i0]) * t,
    };
  };

  // Global clearance check so grandstands & poles never intrude onto another nearby track loop
  const isClearOfCircuit = (wx: number, wz: number, minRadius: number): boolean => {
    const minSq = minRadius * minRadius;
    for (let i = 0; i < n; i += 2) {
      const dx = wx - samples[i].x;
      const dz = wz - samples[i].z;
      if (dx * dx + dz * dz < minSq) return false;
    }
    return true;
  };

  const dummy = new THREE.Object3D();
  // Gently adapt curvature thresholds for full-length GP circuits (> 3.7 km) while keeping physical curb/road widths fixed
  const kappaScale = Math.min(1, Math.pow(3700 / totalArc, 0.58));

  // ==================== A. APEX RED-AND-WHITE CURBS (1 InstancedMesh) ====================
  const curbMatrices: THREE.Matrix4[] = [];
  const curbColors: THREE.Color[] = [];
  const colorCurbRed = new THREE.Color('#d92332');
  const colorCurbWhite = new THREE.Color('#dce4ef');

  const CURB_MIN_KAPPA = 0.0062 * kappaScale;
  interface SampleRun {
    start: number;
    end: number;
    sign: 1 | -1;
  }
  const curbRuns: SampleRun[] = [];
  let runStart = -1;
  let runSign: 1 | -1 = 1;

  for (let i = 0; i < n; i++) {
    const k = signedKappa[i];
    const active = Math.abs(k) >= CURB_MIN_KAPPA;
    const sgn: 1 | -1 = k >= 0 ? 1 : -1;
    if (active) {
      if (runStart < 0) {
        runStart = i;
        runSign = sgn;
      } else if (sgn !== runSign) {
        curbRuns.push({ start: runStart, end: i - 1, sign: runSign });
        runStart = i;
        runSign = sgn;
      }
    } else if (runStart >= 0) {
      curbRuns.push({ start: runStart, end: i - 1, sign: runSign });
      runStart = -1;
    }
  }
  if (runStart >= 0) {
    curbRuns.push({ start: runStart, end: n - 1, sign: runSign });
  }

  // Place uniform 1.24m flat beveled red/white curb blocks flush along inner apex boundary edge
  const curbLateral = TRACK_HALF_WIDTH + 0.68; // spans [TRACK_HALF_WIDTH + 0.21 .. +1.15] flush outside 0.42m line
  const curbStepLen = 1.24;

  for (const run of curbRuns) {
    const centerArcLen = cumArc[run.end + 1] - cumArc[run.start];
    if (centerArcLen < 11.5) continue;

    // Build inner boundary polyline for this corner
    const pts: { x: number; z: number; cum: number }[] = [];
    let innerAccum = 0;
    for (let idx = run.start; idx <= run.end; idx++) {
      const s = samples[idx % n];
      const px = s.x + s.nx * run.sign * curbLateral;
      const pz = s.z + s.nz * run.sign * curbLateral;
      if (pts.length > 0) {
        const prev = pts[pts.length - 1];
        innerAccum += Math.hypot(px - prev.x, pz - prev.z);
      }
      pts.push({ x: px, z: pz, cum: innerAccum });
    }

    if (innerAccum < 6.0 || pts.length < 2) continue;

    let segPtr = 0;
    let blockIdx = 0;
    for (let d = curbStepLen * 0.5; d <= innerAccum - curbStepLen * 0.5; d += curbStepLen) {
      while (segPtr < pts.length - 2 && pts[segPtr + 1].cum < d) {
        segPtr++;
      }
      const p0 = pts[segPtr];
      const p1 = pts[segPtr + 1];
      const segL = Math.max(1e-4, p1.cum - p0.cum);
      const t = Math.max(0, Math.min(1, (d - p0.cum) / segL));
      const ix = p0.x + (p1.x - p0.x) * t;
      const iz = p0.z + (p1.z - p0.z) * t;
      const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);

      // Gentle end-taper on entry & exit blocks
      const edgeDist = Math.min(d, innerAccum - d);
      const taper = edgeDist < 1.6 ? 0.72 + 0.28 * (edgeDist / 1.6) : 1.0;

      dummy.position.set(ix, 0.017 * taper, iz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(taper, taper, 1.0);
      dummy.updateMatrix();
      curbMatrices.push(dummy.matrix.clone());
      curbColors.push(blockIdx % 2 === 0 ? colorCurbRed : colorCurbWhite);
      blockIdx++;
    }
  }

  // ==================== B. 150m / 100m / 50m BRAKE MARKER BOARDS (4 InstancedMeshes) ====================
  const brakePostMatrices: THREE.Matrix4[] = [];
  const brake150Matrices: THREE.Matrix4[] = [];
  const brake100Matrices: THREE.Matrix4[] = [];
  const brake50Matrices: THREE.Matrix4[] = [];

  const SHARP_CORNER_KAPPA = 0.0132 * kappaScale;
  const TURN_IN_KAPPA = 0.0092 * kappaScale;
  const rawSharpRuns: SampleRun[] = [];
  let sStart = -1;
  let sSign: 1 | -1 = 1;
  for (let i = 0; i < n; i++) {
    const k = signedKappa[i];
    const sharp = Math.abs(k) >= SHARP_CORNER_KAPPA;
    const sgn: 1 | -1 = k >= 0 ? 1 : -1;
    if (sharp) {
      if (sStart < 0) {
        sStart = i;
        sSign = sgn;
      } else if (sgn !== sSign) {
        rawSharpRuns.push({ start: sStart, end: i - 1, sign: sSign });
        sStart = i;
        sSign = sgn;
      }
    } else if (sStart >= 0) {
      rawSharpRuns.push({ start: sStart, end: i - 1, sign: sSign });
      sStart = -1;
    }
  }
  if (sStart >= 0) {
    rawSharpRuns.push({ start: sStart, end: n - 1, sign: sSign });
  }

  // Merge multi-apex clusters separated by < 24m in the same turn direction (e.g. Shanghai T1-T2)
  const mergedSharpRuns: SampleRun[] = [];
  for (const r of rawSharpRuns) {
    const prev = mergedSharpRuns[mergedSharpRuns.length - 1];
    if (
      prev &&
      prev.sign === r.sign &&
      cumArc[r.start] - cumArc[prev.end + 1] < 24.0
    ) {
      prev.end = r.end;
    } else {
      mergedSharpRuns.push({ ...r });
    }
  }

  const acceptedEntryArcs: number[] = [];
  const gantryArc = 11.2;

  for (const cluster of mergedSharpRuns) {
    // Walk backward up to ~35m from cluster.start to find actual turn-in point where |kappa| > TURN_IN_KAPPA
    let entryIdx = cluster.start;
    for (let step = 1; step <= 14; step++) {
      const cand = (cluster.start - step + n) % n;
      if (
        Math.abs(signedKappa[cand]) >= TURN_IN_KAPPA &&
        Math.sign(signedKappa[cand]) === cluster.sign
      ) {
        entryIdx = cand;
      } else {
        break;
      }
    }

    const entryArc = cumArc[entryIdx];
    if (acceptedEntryArcs.some((prevArc) => circularArcDist(entryArc, prevArc) < 120)) {
      continue;
    }

    // Verify fast straight / flat-out high-speed approach across [20m .. 104m] before turn-in
    let sumAbsK = 0;
    let maxAbsK = 0;
    let probeCount = 0;
    for (let back = 20; back <= 104; back += 7) {
      const p = sampleAtArc(entryArc - back);
      const ak = Math.abs(p.signedKappa);
      sumAbsK += ak;
      if (ak > maxAbsK) maxAbsK = ak;
      probeCount++;
    }
    const avgAbsK = sumAbsK / Math.max(1, probeCount);
    if (avgAbsK > 0.0084 || maxAbsK > 0.0135) {
      continue;
    }

    acceptedEntryArcs.push(entryArc);
    // Outer barrier side: left wall (-1) for right-hand corners (+1); right wall (+1) for left-hand corners (-1)
    const outerSign: 1 | -1 = cluster.sign > 0 ? -1 : 1;

    const markerDists = [150, 100, 50] as const;
    for (const dist of markerDists) {
      const boardArc = wrapArc(entryArc - dist);
      // Do not collide with 3D starting gantry pylons
      if (circularArcDist(boardArc, gantryArc) < 7.5) continue;

      const pt = sampleAtArc(boardArc);
      // Skip 150m/100m board if that point is still inside the tight apex of a preceding corner
      if (dist >= 100 && Math.abs(pt.signedKappa) > 0.0118) continue;

      // Face directly toward oncoming cars (-tx, -tz), angled ~5° inward toward track centerline
      const faceYaw = Math.atan2(-pt.tx, -pt.tz) + outerSign * 0.09;
      const boardLat = outerSign * (TRACK_WALL_LIMIT - 0.58);
      const bx = pt.x + pt.nx * boardLat;
      const bz = pt.z + pt.nz * boardLat;
      const boardY = 2.18; // bottom at ~1.49m -> cleanly above any F1 car roof & clear of fence chevrons

      // Sign face matrix
      dummy.position.set(bx, boardY, bz);
      dummy.rotation.set(0, faceYaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      const faceMat = dummy.matrix.clone();
      if (dist === 150) brake150Matrices.push(faceMat);
      else if (dist === 100) brake100Matrices.push(faceMat);
      else brake50Matrices.push(faceMat);

      // Matte dark carbon backing plate (slightly behind sign face)
      const backShift = 0.032;
      dummy.position.set(
        bx + Math.sin(faceYaw) * -backShift,
        boardY,
        bz + Math.cos(faceYaw) * -backShift
      );
      dummy.rotation.set(0, faceYaw, 0);
      dummy.scale.set(1.12, 1.44, 0.05);
      dummy.updateMatrix();
      brakePostMatrices.push(dummy.matrix.clone());

      // Slim vertical dark stanchion post connecting sign to outer wall apron
      const postLat = outerSign * (TRACK_WALL_LIMIT - 0.14);
      dummy.position.set(pt.x + pt.nx * postLat, 1.45, pt.z + pt.nz * postLat);
      dummy.rotation.set(0, pt.heading, 0);
      dummy.scale.set(0.09, 2.9, 0.09);
      dummy.updateMatrix();
      brakePostMatrices.push(dummy.matrix.clone());

      // Short horizontal bracket arm from wall stanchion to sign backing
      const midLat = outerSign * (TRACK_WALL_LIMIT - 0.36);
      dummy.position.set(pt.x + pt.nx * midLat, boardY, pt.z + pt.nz * midLat);
      dummy.rotation.set(0, pt.heading, 0);
      dummy.scale.set(0.48, 0.08, 0.08);
      dummy.updateMatrix();
      brakePostMatrices.push(dummy.matrix.clone());
    }
  }

  // ==================== C. MAIN-STRAIGHT MINIMALIST GRANDSTANDS (2 InstancedMeshes) ====================
  const grandstandBodyMatrices: THREE.Matrix4[] = [];
  const grandstandNeonMatrices: THREE.Matrix4[] = [];

  // Place modular 18m stepped dark grandstand bays outside the main pit straight barrier walls
  // Set back >= 10.5m outside TRACK_WALL_LIMIT so they NEVER block the 3D Starting Gantry or Chase Camera
  const gsStartOffset = totalArc > 4500 ? -186 : -96;
  const gsEndOffset = totalArc > 4500 ? 120 : 84;
  const pitStartOffset = totalArc > 4500 ? -150 : -78;
  const pitEndOffset = totalArc > 4500 ? 102 : 66;
  for (let sOffset = gsStartOffset; sOffset <= gsEndOffset; sOffset += 18) {
    const pt = sampleAtArc(sOffset);
    if (Math.abs(pt.signedKappa) > 0.0048) continue;

    // 1. Primary 2-Tier Stepped Main Grandstand Silhouette on outer left side (side = -1)
    {
      const side = -1;
      const tier1Lat = side * (TRACK_WALL_LIMIT + 11.4);
      const tier2Lat = side * (TRACK_WALL_LIMIT + 15.2);
      const t1x = pt.x + pt.nx * tier1Lat;
      const t1z = pt.z + pt.nz * tier1Lat;
      const t2x = pt.x + pt.nx * tier2Lat;
      const t2z = pt.z + pt.nz * tier2Lat;

      if (
        isClearOfCircuit(t1x, t1z, TRACK_WALL_LIMIT + 7.5) &&
        isClearOfCircuit(t2x, t2z, TRACK_WALL_LIMIT + 9.5)
      ) {
        // Tier 1 lower stepped dark seating block
        dummy.position.set(t1x, 1.2, t1z);
        dummy.rotation.set(0, pt.heading, 0);
        dummy.scale.set(3.8, 2.4, 16.5);
        dummy.updateMatrix();
        grandstandBodyMatrices.push(dummy.matrix.clone());

        // Tier 2 upper stepped dark seating block
        dummy.position.set(t2x, 2.35, t2z);
        dummy.rotation.set(0, pt.heading, 0);
        dummy.scale.set(4.4, 4.7, 16.5);
        dummy.updateMatrix();
        grandstandBodyMatrices.push(dummy.matrix.clone());

        // Sleek cantilevered minimalist canopy overhang
        const canopyLat = side * (TRACK_WALL_LIMIT + 13.5);
        dummy.position.set(
          pt.x + pt.nx * canopyLat,
          6.35,
          pt.z + pt.nz * canopyLat
        );
        dummy.rotation.set(0, pt.heading, -0.07);
        dummy.scale.set(7.0, 0.3, 16.6);
        dummy.updateMatrix();
        grandstandBodyMatrices.push(dummy.matrix.clone());

        // Subtle rear vertical architectural fin columns (2 per bay)
        for (const zLocal of [-5.5, 5.5]) {
          const colLat = side * (TRACK_WALL_LIMIT + 17.1);
          dummy.position.set(
            pt.x + pt.nx * colLat + pt.tx * zLocal,
            3.2,
            pt.z + pt.nz * colLat + pt.tz * zLocal
          );
          dummy.rotation.set(0, pt.heading, 0);
          dummy.scale.set(0.45, 6.4, 0.55);
          dummy.updateMatrix();
          grandstandBodyMatrices.push(dummy.matrix.clone());
        }

        // Thin horizontal cool/neon LED fascia strips (Tier 1, Tier 2, Canopy leading edge)
        const stripSpecs: [number, number][] = [
          [side * (TRACK_WALL_LIMIT + 9.46), 2.36],
          [side * (TRACK_WALL_LIMIT + 12.96), 4.66],
          [side * (TRACK_WALL_LIMIT + 10.02), 6.12],
        ];
        for (const [sLat, sy] of stripSpecs) {
          dummy.position.set(pt.x + pt.nx * sLat, sy, pt.z + pt.nz * sLat);
          dummy.rotation.set(0, pt.heading, 0);
          dummy.scale.set(0.08, 0.07, 16.45);
          dummy.updateMatrix();
          grandstandNeonMatrices.push(dummy.matrix.clone());
        }
      }
    }

    // 2. Low-profile Pit-Building / Opposite Terrace Silhouette on inner right side (side = +1)
    if (sOffset >= pitStartOffset && sOffset <= pitEndOffset) {
      const side = 1;
      const pitLat = side * (TRACK_WALL_LIMIT + 12.0);
      const px = pt.x + pt.nx * pitLat;
      const pz = pt.z + pt.nz * pitLat;
      if (isClearOfCircuit(px, pz, TRACK_WALL_LIMIT + 8.0)) {
        dummy.position.set(px, 1.65, pz);
        dummy.rotation.set(0, pt.heading, 0);
        dummy.scale.set(4.0, 3.3, 16.5);
        dummy.updateMatrix();
        grandstandBodyMatrices.push(dummy.matrix.clone());

        const stripLat = side * (TRACK_WALL_LIMIT + 9.96);
        dummy.position.set(pt.x + pt.nx * stripLat, 3.26, pt.z + pt.nz * stripLat);
        dummy.rotation.set(0, pt.heading, 0);
        dummy.scale.set(0.08, 0.07, 16.45);
        dummy.updateMatrix();
        grandstandNeonMatrices.push(dummy.matrix.clone());
      }
    }
  }

  // ==================== D. LONG-STRAIGHT SLENDER LIGHT POLES (2 InstancedMeshes) ====================
  const lightPoleBodyMatrices: THREE.Matrix4[] = [];
  const lightPoleGlowMatrices: THREE.Matrix4[] = [];

  const poleStartArc = gsEndOffset + 38;
  const poleEndArc = totalArc + gsStartOffset - 16;
  for (let arc = poleStartArc; arc < poleEndArc; arc += 38) {
    const pt = sampleAtArc(arc);
    // Place only along genuine high-speed straights outside the main grandstand zone
    if (Math.abs(pt.signedKappa) > 0.0042) continue;

    for (const side of [-1, 1] as const) {
      const baseLat = side * (TRACK_WALL_LIMIT + 2.05);
      const lx = pt.x + pt.nx * baseLat;
      const lz = pt.z + pt.nz * baseLat;
      if (!isClearOfCircuit(lx, lz, TRACK_WALL_LIMIT + 1.45)) continue;

      // Slender vertical dark mast (7.6m tall)
      dummy.position.set(lx, 3.8, lz);
      dummy.rotation.set(0, pt.heading, 0);
      dummy.scale.set(0.15, 7.6, 0.15);
      dummy.updateMatrix();
      lightPoleBodyMatrices.push(dummy.matrix.clone());

      // Sleek top overhang arm reaching inward toward barrier wall top
      const armLat = side * (TRACK_WALL_LIMIT + 1.25);
      dummy.position.set(pt.x + pt.nx * armLat, 7.56, pt.z + pt.nz * armLat);
      dummy.rotation.set(0, pt.heading, 0);
      dummy.scale.set(1.65, 0.1, 0.12);
      dummy.updateMatrix();
      lightPoleBodyMatrices.push(dummy.matrix.clone());

      // Cool-light horizontal luminaire filament under overhang arm (enhances 300+ km/h optical flow)
      const glowLat = side * (TRACK_WALL_LIMIT + 1.15);
      dummy.position.set(pt.x + pt.nx * glowLat, 7.48, pt.z + pt.nz * glowLat);
      dummy.rotation.set(0, pt.heading, 0);
      dummy.scale.set(1.32, 0.055, 0.08);
      dummy.updateMatrix();
      lightPoleGlowMatrices.push(dummy.matrix.clone());

      // Subtle vertical upper-mast neon pin-stripe
      const pinLat = side * (TRACK_WALL_LIMIT + 1.95);
      dummy.position.set(pt.x + pt.nx * pinLat, 5.9, pt.z + pt.nz * pinLat);
      dummy.rotation.set(0, pt.heading, 0);
      dummy.scale.set(0.04, 2.6, 0.04);
      dummy.updateMatrix();
      lightPoleGlowMatrices.push(dummy.matrix.clone());
    }
  }

  // ==================== SHARED GEOMETRIES, MATERIALS & TEXTURES ====================
  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  const curbBoxGeo = new THREE.BoxGeometry(0.94, 0.034, 1.24);
  const brakeSignPlaneGeo = new THREE.PlaneGeometry(1.06, 1.38);

  const tex150 = createBrakeMarkerTexture('150', lineHex);
  const tex100 = createBrakeMarkerTexture('100', lineHex);
  const tex50 = createBrakeMarkerTexture('50', lineHex);

  const curbMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.62,
    metalness: 0.16,
  });

  const darkArchMat = new THREE.MeshStandardMaterial({
    color: '#0b0f16',
    roughness: 0.8,
    metalness: 0.28,
  });

  // Blend complementary neon lineHex with cool ice-cyan so horizontal grandstand strips stay subtle & refined
  const coolNeonColor = new THREE.Color(lineHex).lerp(
    new THREE.Color('#7dd3fc'),
    0.45
  );
  const grandstandNeonMat = new THREE.MeshBasicMaterial({
    color: coolNeonColor,
    transparent: true,
    opacity: 0.72,
    toneMapped: false,
  });

  const lightPoleGlowMat = new THREE.MeshBasicMaterial({
    color: '#bae6fd',
    transparent: true,
    opacity: 0.65,
    toneMapped: false,
  });

  const mat150 = new THREE.MeshBasicMaterial({
    map: tex150,
    color: '#e8eef7',
  });
  const mat100 = new THREE.MeshBasicMaterial({
    map: tex100,
    color: '#e8eef7',
  });
  const mat50 = new THREE.MeshBasicMaterial({
    map: tex50,
    color: '#e8eef7',
  });

  const createdMeshes: THREE.InstancedMesh[] = [];
  const register = (m: THREE.InstancedMesh | null) => {
    if (m) {
      createdMeshes.push(m);
      group.add(m);
    }
  };

  register(createInstancedFromMatrices(curbBoxGeo, curbMat, curbMatrices, curbColors));
  register(createInstancedFromMatrices(unitBoxGeo, darkArchMat, brakePostMatrices));
  register(createInstancedFromMatrices(brakeSignPlaneGeo, mat150, brake150Matrices));
  register(createInstancedFromMatrices(brakeSignPlaneGeo, mat100, brake100Matrices));
  register(createInstancedFromMatrices(brakeSignPlaneGeo, mat50, brake50Matrices));
  register(createInstancedFromMatrices(unitBoxGeo, darkArchMat, grandstandBodyMatrices));
  register(createInstancedFromMatrices(unitBoxGeo, grandstandNeonMat, grandstandNeonMatrices));
  register(createInstancedFromMatrices(unitBoxGeo, darkArchMat, lightPoleBodyMatrices));
  register(createInstancedFromMatrices(unitBoxGeo, lightPoleGlowMat, lightPoleGlowMatrices));

  const dispose = () => {
    for (const m of createdMeshes) {
      m.dispose();
    }
    unitBoxGeo.dispose();
    curbBoxGeo.dispose();
    brakeSignPlaneGeo.dispose();
    curbMat.dispose();
    darkArchMat.dispose();
    grandstandNeonMat.dispose();
    lightPoleGlowMat.dispose();
    mat150.dispose();
    mat100.dispose();
    mat50.dispose();
    tex150.dispose();
    tex100.dispose();
    tex50.dispose();
  };

  return { group, dispose };
}

/**
 * Batches all 12 or 24 Starting Grid U-Boxes (or 1 Pole U-Box in Practice) into a single InstancedMesh.
 */
function buildStartingGridInstancedBundle(
  circuit: CircuitGeometryData,
  sessionMode: TrackSessionMode,
  gridCarCount: number
): { mesh: THREE.InstancedMesh; dispose: () => void } {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.72,
    toneMapped: false,
  });

  const matrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const slotOrigin = new THREE.Matrix4();
  const localPart = new THREE.Matrix4();

  const pushBoxAt = (x: number, z: number, heading: number, lengthRail: number, widthStop: number) => {
    dummy.position.set(x, 0.026, z);
    dummy.rotation.set(0, heading, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    slotOrigin.copy(dummy.matrix);

    // Front stop bar
    dummy.position.set(0, 0, 2.95);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(widthStop, 1, 0.14);
    dummy.updateMatrix();
    localPart.multiplyMatrices(slotOrigin, dummy.matrix);
    matrices.push(localPart.clone());

    // Left & Right U-bracket side rails
    for (const rx of [-widthStop * 0.48, widthStop * 0.48]) {
      dummy.position.set(rx, 0, 1.55);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.12, 1, lengthRail);
      dummy.updateMatrix();
      localPart.multiplyMatrices(slotOrigin, dummy.matrix);
      matrices.push(localPart.clone());
    }
  };

  if (sessionMode === 'race') {
    const totalSlots = Math.max(1, gridCarCount);
    for (let s = 0; s < totalSlots; s++) {
      const slot = getGridSlotPose(circuit, s);
      pushBoxAt(slot.x, slot.z, slot.heading, 2.9, 2.8);
    }
  } else {
    const startSample = circuit.samples[0];
    pushBoxAt(startSample.x, startSample.z, startSample.heading, 3.2, 2.9);
  }

  const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
  mesh.name = 'f1-starting-grid-instanced';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  for (let i = 0; i < matrices.length; i++) {
    mesh.setMatrixAt(i, matrices[i]);
  }
  mesh.instanceMatrix.needsUpdate = true;

  const dispose = () => {
    mesh.dispose();
    geo.dispose();
    mat.dispose();
  };

  return { mesh, dispose };
}

/**
 * Dark-Neon F1 Track Circuit:
 * - Glowing complementary-color boundary lines + 4.5m translucent stadium fences with directional chevrons
 * - Instanced red/white apex curbs, 150m/100m/50m brake marker boards, minimalist stepped grandstands & light poles
 * - Batched 12/24-car starting grid U-boxes & 3D physical carbon Starting Gantry with 5 red light pods
 * - Every BufferGeometry, Material, CanvasTexture & InstancedMesh is explicitly disposed on track switch or exit.
 */
export const TrackCircuitMesh: React.FC<TrackCircuitMeshProps> = ({
  trackId,
  sessionMode,
  gridCarCount = 12,
  teamAccentHex,
  startLightsLit,
  trackPoseRef,
}) => {
  const circuit = TRACK_CIRCUITS[trackId];

  const lineHex = useMemo(
    () => getComplementaryHex(teamAccentHex),
    [teamAccentHex]
  );

  const chevronTex = useMemo(() => createBarrierChevronTexture(), []);

  const wallBodyMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: lineHex,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [lineHex]
  );

  const wallEdgeMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: lineHex,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [lineHex]
  );

  const wallArrowMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: chevronTex,
        color: '#ffffff',
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [chevronTex]
  );

  useEffect(() => {
    return () => {
      wallBodyMat.dispose();
      wallEdgeMat.dispose();
    };
  }, [wallBodyMat, wallEdgeMat]);

  useEffect(() => {
    return () => {
      wallArrowMat.dispose();
      chevronTex.dispose();
    };
  }, [wallArrowMat, chevronTex]);

  // Subtle brief opacity pulse across both barriers when car grazes the outer barrier
  useFrame(() => {
    const flash = trackPoseRef.current.wallRubFlash;
    wallBodyMat.opacity = 0.1 + flash * 0.2;
    wallEdgeMat.opacity = 0.48 + flash * 0.45;
    wallArrowMat.opacity = 0.65 + flash * 0.3;
  });

  const gantryCarbonMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#11141a',
        roughness: 0.42,
        metalness: 0.55,
      }),
    []
  );
  const podHousingMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#090b0f',
        roughness: 0.65,
        metalness: 0.35,
      }),
    []
  );

  const {
    leftGeo,
    rightGeo,
    leftWallGeo,
    rightWallGeo,
    leftTopGeo,
    rightTopGeo,
    leftBotGeo,
    rightBotGeo,
    startLineGeo,
  } = useMemo(() => {
    const left = buildBoundaryRibbonGeometry(circuit.samples, 'left', 0.42, 0.024);
    const right = buildBoundaryRibbonGeometry(circuit.samples, 'right', 0.42, 0.024);
    const leftWall = buildBarrierWallGeometry(circuit.samples, 'left', 0.02, 4.52, 22);
    const rightWall = buildBarrierWallGeometry(circuit.samples, 'right', 0.02, 4.52, 22);
    const leftTop = buildBarrierWallGeometry(circuit.samples, 'left', 4.44, 4.55, 22);
    const rightTop = buildBarrierWallGeometry(circuit.samples, 'right', 4.44, 4.55, 22);
    const leftBot = buildBarrierWallGeometry(circuit.samples, 'left', 0.02, 0.12, 22);
    const rightBot = buildBarrierWallGeometry(circuit.samples, 'right', 0.02, 0.12, 22);
    const start = new THREE.PlaneGeometry(TRACK_HALF_WIDTH * 2, 1.2);
    start.rotateX(-Math.PI / 2);
    start.translate(0, 0.028, 0);
    return {
      leftGeo: left,
      rightGeo: right,
      leftWallGeo: leftWall,
      rightWallGeo: rightWall,
      leftTopGeo: leftTop,
      rightTopGeo: rightTop,
      leftBotGeo: leftBot,
      rightBotGeo: rightBot,
      startLineGeo: start,
    };
  }, [circuit]);

  useEffect(() => {
    return () => {
      leftGeo.dispose();
      rightGeo.dispose();
      leftWallGeo.dispose();
      rightWallGeo.dispose();
      leftTopGeo.dispose();
      rightTopGeo.dispose();
      leftBotGeo.dispose();
      rightBotGeo.dispose();
      startLineGeo.dispose();
    };
  }, [
    leftGeo,
    rightGeo,
    leftWallGeo,
    rightWallGeo,
    leftTopGeo,
    rightTopGeo,
    leftBotGeo,
    rightBotGeo,
    startLineGeo,
  ]);

  useEffect(() => {
    return () => {
      gantryCarbonMat.dispose();
      podHousingMat.dispose();
    };
  }, [gantryCarbonMat, podHousingMat]);

  // Rebuild dark-neon curbs, brake marker boards, grandstands & light poles automatically on track switch
  const referenceBundle = useMemo(
    () => buildDarkNeonReferenceBundle(circuit, lineHex),
    [circuit, lineHex]
  );
  useEffect(() => () => referenceBundle.dispose(), [referenceBundle]);

  // Rebuild batched 12/24 starting grid U-boxes cleanly on track / mode / grid size switch
  const gridBundle = useMemo(
    () => buildStartingGridInstancedBundle(circuit, sessionMode, gridCarCount),
    [circuit, sessionMode, gridCarCount]
  );
  useEffect(() => () => gridBundle.dispose(), [gridBundle]);

  const startSample = circuit.samples[0];
  const gantryX = startSample.x + startSample.tx * 11.2;
  const gantryZ = startSample.z + startSample.tz * 11.2;
  const pylonOffset = TRACK_HALF_WIDTH + 1.5;
  const groundSpan = Math.max(
    2000,
    Math.ceil(Math.max(circuit.maxX - circuit.minX, circuit.maxZ - circuit.minZ) + 2200)
  );

  const neonBoundaryColor = useMemo(
    () => new THREE.Color(lineHex).multiplyScalar(1.42),
    [lineHex]
  );

  return (
    <group name="f1-track-run-circuit">
      {/* Matte dark obsidian circuit ground plane covering the full active circuit & long-straight horizon */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[circuit.centerX, -0.005, circuit.centerZ]}
        receiveShadow
      >
        <planeGeometry args={[groundSpan, groundSpan]} />
        <meshStandardMaterial color="#05060a" roughness={0.9} metalness={0.12} />
      </mesh>

      {/* Left & Right glowing complementary-color boundary lines */}
      <mesh geometry={leftGeo}>
        <meshBasicMaterial
          color={neonBoundaryColor}
          side={THREE.DoubleSide}
          toneMapped={false}
        />
      </mesh>
      <mesh geometry={rightGeo}>
        <meshBasicMaterial
          color={neonBoundaryColor}
          side={THREE.DoubleSide}
          toneMapped={false}
        />
      </mesh>

      {/* Dark-Neon Track Reference Objects (Curbs + 150/100/50m Brake Boards + Grandstands + Light Poles) */}
      <primitive object={referenceBundle.group} />

      {/* 4.5m tall translucent stadium fences (same color as track lines, high transparency) */}
      <mesh geometry={leftWallGeo} material={wallBodyMat} />
      <mesh geometry={rightWallGeo} material={wallBodyMat} />
      {/* White forward-pointing directional chevrons (>>>) layered directly onto the same wall geometries */}
      <mesh geometry={leftWallGeo} material={wallArrowMat} />
      <mesh geometry={rightWallGeo} material={wallArrowMat} />
      {/* Brighter thin top & bottom trim edges along both tall fences */}
      <mesh geometry={leftTopGeo} material={wallEdgeMat} />
      <mesh geometry={rightTopGeo} material={wallEdgeMat} />
      <mesh geometry={leftBotGeo} material={wallEdgeMat} />
      <mesh geometry={rightBotGeo} material={wallEdgeMat} />

      {/* Glowing Start / Finish transverse bar */}
      <mesh
        geometry={startLineGeo}
        position={[startSample.x, 0, startSample.z]}
        rotation={[0, startSample.heading, 0]}
      >
        <meshBasicMaterial
          color="#ffffff"
          side={THREE.DoubleSide}
          toneMapped={false}
        />
      </mesh>

      {/* Batched 12-Car / 24-Car Starting Grid U-Bracket Lines (or 1 Pole Box in Practice) */}
      <primitive object={gridBundle.mesh} />

      {/* ==================== 3D PHYSICAL CARBON STARTING GANTRY & 5 RED LIGHTS ==================== */}
      <group
        name="f1-starting-gantry"
        position={[gantryX, 0, gantryZ]}
        rotation={[0, startSample.heading, 0]}
      >
        {/* Left & Right minimalist dark carbon vertical pylons */}
        {([-pylonOffset, pylonOffset] as const).map((px) => (
          <group key={`gantry-pylon-${px}`} position={[px, 0, 0]}>
            <mesh position={[0, 3.1, 0]} material={gantryCarbonMat}>
              <boxGeometry args={[0.55, 6.2, 0.72]} />
            </mesh>
            {/* Subtle neon accent trim strip on inner pylon edge */}
            <mesh position={[px > 0 ? -0.29 : 0.29, 3.1, 0]}>
              <boxGeometry args={[0.04, 5.8, 0.12]} />
              <meshBasicMaterial color={lineHex} toneMapped={false} />
            </mesh>
          </group>
        ))}

        {/* Overhead dark carbon cross-beam */}
        <mesh position={[0, 6.0, 0]} material={gantryCarbonMat}>
          <boxGeometry args={[pylonOffset * 2 + 0.8, 0.56, 0.68]} />
        </mesh>
        {/* Overhead neon complementary accent trim line */}
        <mesh position={[0, 6.3, -0.35]}>
          <boxGeometry args={[pylonOffset * 2 + 0.4, 0.06, 0.04]} />
          <meshBasicMaterial color={lineHex} toneMapped={false} />
        </mesh>

        {/* Center FIA 5-Pod Suspended Red Light Bar */}
        <group position={[0, 4.72, -0.18]}>
          {/* Mounting struts from overhead cross-beam */}
          {([-2.3, 2.3] as const).map((sx) => (
            <mesh key={`strut-${sx}`} position={[sx, 0.72, 0]} material={gantryCarbonMat}>
              <boxGeometry args={[0.12, 0.95, 0.16]} />
            </mesh>
          ))}
          {/* Horizontal backing spine */}
          <mesh position={[0, 0.12, 0.12]} material={gantryCarbonMat}>
            <boxGeometry args={[5.8, 0.22, 0.18]} />
          </mesh>

          {/* 5 Physical F1 Red Light Pods (each with dual stacked glowing circular lenses facing -Z) */}
          {[-2.1, -1.05, 0, 1.05, 2.1].map((lx, idx) => {
            const lit = idx + 1 <= startLightsLit;
            return (
              <group key={`gantry-pod-${idx}`} position={[lx, 0, 0]}>
                {/* Matte dark carbon pod shroud */}
                <mesh material={podHousingMat}>
                  <boxGeometry args={[0.74, 1.18, 0.34]} />
                </mesh>
                {/* Upper & Lower circular glowing red light lenses facing starting grid (-Z) */}
                {([0.27, -0.27] as const).map((ly, lIdx) => (
                  <group key={`lens-${lIdx}`} position={[0, ly, -0.18]}>
                    {/* Protective cylindrical visor hood */}
                    <mesh rotation={[Math.PI / 2, 0, 0]} material={gantryCarbonMat}>
                      <cylinderGeometry args={[0.23, 0.23, 0.1, 20, 1, true]} />
                    </mesh>
                    {/* Glowing circular LED lamp lens */}
                    <mesh position={[0, 0, -0.02]} rotation={[Math.PI / 2, 0, 0]}>
                      <cylinderGeometry args={[0.2, 0.2, 0.04, 20]} />
                      <meshStandardMaterial
                        color={lit ? '#ff2424' : '#261414'}
                        emissive="#ff1212"
                        emissiveIntensity={lit ? 4.8 : 0.05}
                        roughness={0.2}
                        metalness={0.1}
                        toneMapped={false}
                      />
                    </mesh>
                  </group>
                ))}
              </group>
            );
          })}

          {/* Subtle red ambient halo glow under the 5 light pods (elevated & tight falloff to avoid car-nose glare) */}
          <pointLight
            position={[0, 0.15, -0.85]}
            color="#ff1a1a"
            intensity={startLightsLit * 0.62}
            distance={10.5}
            decay={2}
          />
        </group>
      </group>
    </group>
  );
};
