import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { TrackCarPose, TrackId, TrackSessionMode } from '../types';
import {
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
 * Chevrons point toward +X (+U = strictly forward along the circuit).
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

    // Lower-middle sightline band (y ~ 1.1m..2.3m on a 4.5m tall fence -> cy ~ 50%..76% from top)
    const cy = h * 0.63;
    const halfH = h * 0.145;
    const chevronW = 54;
    const strokeW = 15;

    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';

    // Draw a crisp pair of sleek forward-pointing white chevrons per tile (with generous clean spacing)
    const centers = [180, 266, 352];
    centers.forEach((cx, idx) => {
      // Subtle progressive brightness toward the leading arrow for natural motion cue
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
 * Minimalist F1 Track Circuit: two glowing complementary-color boundary lines,
 * 4.5m high translucent stadium fences with white directional chevrons at the exact air-wall limit,
 * a glowing Start/Finish transverse line, and a dark obsidian ground plane (no curbs or buildings).
 * Every BufferGeometry, Material & Texture is explicitly disposed when switching tracks or exiting Track Run.
 */
export const TrackCircuitMesh: React.FC<TrackCircuitMeshProps> = ({
  trackId,
  sessionMode,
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
    // 4.5m tall translucent stadium fences at exact TRACK_WALL_LIMIT with top & bottom edge trim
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

  const startSample = circuit.samples[0];
  const gantryX = startSample.x + startSample.tx * 11.2;
  const gantryZ = startSample.z + startSample.tz * 11.2;
  const pylonOffset = TRACK_HALF_WIDTH + 1.5;

  const gridSlots = useMemo(
    () =>
      sessionMode === 'race'
        ? Array.from({ length: 12 }, (_, slot) => getGridSlotPose(circuit, slot))
        : [],
    [circuit, sessionMode]
  );

  return (
    <group name="f1-track-run-circuit">
      {/* Matte dark obsidian circuit ground plane covering the full active circuit */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[circuit.centerX, -0.005, circuit.centerZ]}
        receiveShadow
      >
        <planeGeometry args={[1800, 1800]} />
        <meshStandardMaterial color="#05060a" roughness={0.9} metalness={0.12} />
      </mesh>

      {/* Left & Right glowing complementary-color boundary lines */}
      <mesh geometry={leftGeo}>
        <meshBasicMaterial
          color={lineHex}
          side={THREE.DoubleSide}
          toneMapped={false}
        />
      </mesh>
      <mesh geometry={rightGeo}>
        <meshBasicMaterial
          color={lineHex}
          side={THREE.DoubleSide}
          toneMapped={false}
        />
      </mesh>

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

      {/* Starting Grid Bracket Lines: 12 staggered F1 U-boxes in Race Mode, or 1 Pole box in Practice */}
      {sessionMode === 'race' ? (
        <group name="f1-12-car-starting-grid">
          {gridSlots.map((slot, idx) => (
            <group
              key={`race-grid-${idx}`}
              position={[slot.x, 0.026, slot.z]}
              rotation={[0, slot.heading, 0]}
            >
              {/* Front stop line */}
              <mesh position={[0, 0, 2.95]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[2.8, 0.14]} />
                <meshBasicMaterial color="#ffffff" transparent opacity={0.82} toneMapped={false} />
              </mesh>
              {/* Left & Right U-bracket side rails */}
              {([-1.35, 1.35] as const).map((x) => (
                <mesh key={`rail-${x}`} position={[x, 0, 1.55]} rotation={[-Math.PI / 2, 0, 0]}>
                  <planeGeometry args={[0.12, 2.9]} />
                  <meshBasicMaterial color="#ffffff" transparent opacity={0.62} toneMapped={false} />
                </mesh>
              ))}
            </group>
          ))}
        </group>
      ) : (
        <group position={[startSample.x, 0.026, startSample.z]} rotation={[0, startSample.heading, 0]}>
          <mesh position={[0, 0, 3.1]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[2.9, 0.14]} />
            <meshBasicMaterial color="#ffffff" transparent opacity={0.7} toneMapped={false} />
          </mesh>
          {([-1.4, 1.4] as const).map((x) => (
            <mesh key={`grid-side-${x}`} position={[x, 0, 1.55]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[0.12, 3.2]} />
              <meshBasicMaterial color="#ffffff" transparent opacity={0.55} toneMapped={false} />
            </mesh>
          ))}
        </group>
      )}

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
        <mesh position={[0, 6.30, -0.35]}>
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
                      <cylinderGeometry args={[0.23, 0.23, 0.10, 20, 1, true]} />
                    </mesh>
                    {/* Glowing circular LED lamp lens */}
                    <mesh position={[0, 0, -0.02]} rotation={[Math.PI / 2, 0, 0]}>
                      <cylinderGeometry args={[0.20, 0.20, 0.04, 20]} />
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

          {/* Subtle red ambient halo glow under the 5 light pods */}
          <pointLight
            position={[0, -0.35, -1.2]}
            color="#ff1a1a"
            intensity={startLightsLit * 1.4}
            distance={18}
          />
        </group>
      </group>
    </group>
  );
};
