import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { TelemetryState } from '../types';

const SHIFT_LED_COLORS = [
  '#22c55e',
  '#22c55e',
  '#22c55e',
  '#ef4444',
  '#ef4444',
  '#ef4444',
  '#3b82f6',
  '#3b82f6',
  '#a855f7',
];

/**
 * Draw crisp F1 steering wheel OLED telemetry screen (including 9-LED RPM shift light bar,
 * live N / 1-8 / R gear, KM/H speed, and DRS status) onto a reusable 256x128 2D canvas.
 * Throttled so redraws only happen when discrete telemetry values change (Mac Safari safe).
 */
function drawDashScreen(
  ctx: CanvasRenderingContext2D,
  gear: number,
  speedInt: number,
  drsActive: boolean,
  activeLeds: number,
  flashAllLeds: boolean,
  blinkDim: boolean
): void {
  // Pure OLED black backdrop
  ctx.fillStyle = '#05080d';
  ctx.fillRect(0, 0, 256, 128);

  // Top 9-LED RPM Shift Light Bar
  const ledCount = SHIFT_LED_COLORS.length;
  const ledStartX = 11;
  const ledGap = 6;
  const ledW = (256 - ledStartX * 2 - ledGap * (ledCount - 1)) / ledCount;
  const ledY = 6;
  const ledH = 11;

  for (let i = 0; i < ledCount; i++) {
    const x = ledStartX + i * (ledW + ledGap);
    const isLit = flashAllLeds || i < activeLeds;
    if (isLit && !blinkDim) {
      ctx.fillStyle = SHIFT_LED_COLORS[i];
      ctx.fillRect(x, ledY, ledW, ledH);
      // Crisp bright inner core highlight for self-illuminated LED bloom look
      ctx.fillStyle = 'rgba(255,255,255,0.38)';
      ctx.fillRect(x + 2, ledY + 2, Math.max(2, ledW - 4), Math.max(2, ledH - 5));
    } else if (isLit && blinkDim) {
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(x, ledY, ledW, ledH);
    } else {
      ctx.fillStyle = '#141922';
      ctx.fillRect(x, ledY, ledW, ledH);
    }
  }

  // Horizontal status accent bar below shift LEDs (red in Reverse, emerald when DRS opens, cyan normal)
  ctx.fillStyle = gear === -1 ? '#ef4444' : drsActive ? '#22c55e' : '#00d2be';
  ctx.fillRect(8, 22, 240, 3.5);

  // Center big live Gear readout (R, N, or 1..8)
  const gearStr = gear === -1 ? 'R' : gear === 0 ? 'N' : String(gear);
  ctx.fillStyle = gear === -1 ? '#f87171' : gear === 0 ? '#e2e8f0' : '#ffffff';
  ctx.font = 'bold 56px "Orbitron", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(gearStr, 128, 66);

  // Live KM/H digital readout right below Gear
  ctx.fillStyle = drsActive ? '#4ade80' : '#00d2be';
  ctx.font = 'bold 19px "Orbitron", monospace';
  ctx.fillText(`${String(speedInt).padStart(3, '0')} KM/H`, 128, 111);

  // Left telemetry column
  ctx.font = 'bold 12px monospace';
  ctx.textAlign = 'left';
  ctx.fillStyle = drsActive ? '#22c55e' : '#64748b';
  ctx.fillText(drsActive ? 'DRS ON' : 'DRS --', 10, 42);
  ctx.fillStyle = '#00d2be';
  ctx.fillText('ERS 98%', 10, 65);
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('BB 56.5', 10, 88);

  // Right tyre temp column
  ctx.textAlign = 'right';
  ctx.fillStyle = '#f59e0b';
  ctx.fillText('FL 98°', 246, 42);
  ctx.fillText('FR 99°', 246, 65);
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('RL 94°', 246, 88);
}

/**
 * Self-contained dynamic CanvasTexture + MeshStandardMaterial (map + emissiveMap)
 * applied directly onto f1_2026.glb's `Steering_Wheel_Screen` mesh.
 */
export const SteeringWheelScreenMesh: React.FC<{
  geometry: THREE.BufferGeometry;
  position?: [number, number, number];
  telemetryRef: React.MutableRefObject<TelemetryState>;
}> = ({ geometry, position, telemetryRef }) => {
  const shiftFlashTimerRef = useRef(0);
  const prevGearRef = useRef(0);
  const lastStateRef = useRef({
    gear: 0,
    speedInt: 0,
    drsActive: false,
    activeLeds: 3,
    flashAllLeds: false,
    blinkDim: false,
  });

  const resources = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    drawDashScreen(ctx, 0, 0, false, 3, false, false);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    // glTF 2.0 UV convention (top-left = 0,0) verified against Steering_Wheel_Screen quad UVs
    tex.flipY = false;
    tex.anisotropy = 4;
    tex.needsUpdate = true;

    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color('#ffffff'),
      emissiveIntensity: 1.35,
      roughness: 0.2,
      metalness: 0.0,
      toneMapped: false,
    });

    return { ctx, tex, mat };
  }, []);

  useEffect(() => {
    return () => {
      resources.mat.dispose();
      resources.tex.dispose();
    };
  }, [resources]);

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const tel = telemetryRef.current;
    const gear = tel.gear;
    const speedInt = Math.round(tel.speed);
    const drsActive = tel.drsOpen > 0.3;

    // Brief full-bar upshift flash when shifting into a higher gear
    if (gear !== prevGearRef.current) {
      if (gear > prevGearRef.current && gear > 0) {
        shiftFlashTimerRef.current = 0.16;
      }
      prevGearRef.current = gear;
    } else if (shiftFlashTimerRef.current > 0) {
      shiftFlashTimerRef.current = Math.max(0, shiftFlashTimerRef.current - dt);
    }

    const isActiveRev = tel.isRacing || tel.isLaunchStaging || tel.speed > 3;
    const rpmLow = gear <= 1 ? 6500 : 10200;
    const norm = Math.max(0, Math.min(1, (tel.rpm - rpmLow) / (14750 - rpmLow)));
    const activeLeds = isActiveRev
      ? Math.round(norm * SHIFT_LED_COLORS.length)
      : 3;
    const flashAllLeds = shiftFlashTimerRef.current > 0;
    const isRedlineBlink = isActiveRev && (norm > 0.92 || flashAllLeds);
    // Quantized ~12 Hz blink state ONLY at redline/shift flash so CanvasTexture stays idle otherwise
    const blinkDim = isRedlineBlink
      ? Math.floor(state.clock.elapsedTime * 14) % 2 === 1
      : false;

    const last = lastStateRef.current;
    if (
      gear !== last.gear ||
      speedInt !== last.speedInt ||
      drsActive !== last.drsActive ||
      activeLeds !== last.activeLeds ||
      flashAllLeds !== last.flashAllLeds ||
      blinkDim !== last.blinkDim
    ) {
      last.gear = gear;
      last.speedInt = speedInt;
      last.drsActive = drsActive;
      last.activeLeds = activeLeds;
      last.flashAllLeds = flashAllLeds;
      last.blinkDim = blinkDim;
      drawDashScreen(
        resources.ctx,
        gear,
        speedInt,
        drsActive,
        activeLeds,
        flashAllLeds,
        blinkDim
      );
      resources.tex.needsUpdate = true;
    }
  });

  return (
    <mesh
      geometry={geometry}
      material={resources.mat}
      position={position}
      castShadow={false}
      receiveShadow={false}
    />
  );
};

const LimbSegment: React.FC<{
  start: [number, number, number];
  end: [number, number, number];
  radiusStart: number;
  radiusEnd?: number;
  material: THREE.Material;
}> = ({ start, end, radiusStart, radiusEnd = radiusStart, material }) => {
  const { position, quaternion, length } = useMemo(() => {
    const a = new THREE.Vector3(...start);
    const b = new THREE.Vector3(...end);
    const dir = b.clone().sub(a);
    const len = dir.length();
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.clone().normalize()
    );
    return { position: mid, quaternion: q, length: len };
  }, [start, end]);

  return (
    <mesh position={position} quaternion={quaternion} material={material} castShadow>
      <cylinderGeometry args={[radiusEnd, radiusStart, length, 12]} />
    </mesh>
  );
};

/**
 * Optional toggleable F1 Driver figure seated inside f1_2026.glb's Cockpit_Interior.
 * Helmet automatically hides in first-person T-Cam / Cockpit views so camera sightline is 100% clear.
 */
export const DriverFigure: React.FC<{
  carbonMat: THREE.Material;
  hideDriverHelmet?: boolean;
}> = ({ carbonMat, hideDriverHelmet = false }) => {
  const mats = useMemo(() => {
    const suitMat = new THREE.MeshStandardMaterial({
      color: '#181c24',
      roughness: 0.82,
      metalness: 0.06,
    });
    const gloveMat = new THREE.MeshStandardMaterial({
      color: '#101318',
      roughness: 0.88,
      metalness: 0.05,
    });
    const tealAccentMat = new THREE.MeshStandardMaterial({
      color: '#00d2be',
      roughness: 0.45,
      metalness: 0.25,
    });
    const helmetShellMat = new THREE.MeshPhysicalMaterial({
      color: '#e8edf4',
      roughness: 0.14,
      metalness: 0.25,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.4,
    });
    const visorMat = new THREE.MeshPhysicalMaterial({
      color: '#081b26',
      roughness: 0.06,
      metalness: 0.92,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 2.0,
    });
    return { suitMat, gloveMat, tealAccentMat, helmetShellMat, visorMat };
  }, []);

  useEffect(() => {
    return () => {
      Object.values(mats).forEach((m) => m.dispose());
    };
  }, [mats]);

  return (
    <group name="f1-driver">
      {/* Reclined Racing Suit Torso */}
      <mesh
        position={[0, 0.44, 0.05]}
        rotation={[-0.68, 0, 0]}
        material={mats.suitMat}
        castShadow
      >
        <capsuleGeometry args={[0.105, 0.16, 8, 16]} />
      </mesh>
      {/* Chest & shoulder accent stripe */}
      <mesh
        position={[0, 0.51, 0.06]}
        rotation={[-0.68, 0, 0]}
        material={mats.tealAccentMat}
      >
        <boxGeometry args={[0.2, 0.032, 0.13]} />
      </mesh>

      {/* Driver Thighs seated forward into Cockpit_Interior */}
      {([-1, 1] as const).map((sign) => (
        <LimbSegment
          key={`driver-thigh-${sign}`}
          start={[sign * 0.064, 0.30, 0.11]}
          end={[sign * 0.064, 0.34, 0.35]}
          radiusStart={0.052}
          radiusEnd={0.044}
          material={mats.suitMat}
        />
      ))}

      {/* Carbon HANS Device Collar */}
      <mesh
        position={[0, 0.565, 0.04]}
        rotation={[Math.PI / 2 + 0.35, 0, -Math.PI * 0.12]}
        material={carbonMat}
        castShadow
      >
        <torusGeometry args={[0.08, 0.016, 10, 20, Math.PI * 1.24]} />
      </mesh>

      {/* Left & Right Arms + Gloves gripping f1_2026.glb's Steering_Wheel at [±0.13, 0.575, 0.41] */}
      {([-1, 1] as const).map((sign) => (
        <group key={`driver-arm-${sign}`}>
          <mesh position={[sign * 0.118, 0.50, 0.06]} material={mats.suitMat} castShadow>
            <sphereGeometry args={[0.046, 12, 12]} />
          </mesh>
          <LimbSegment
            start={[sign * 0.118, 0.50, 0.06]}
            end={[sign * 0.142, 0.485, 0.24]}
            radiusStart={0.040}
            radiusEnd={0.035}
            material={mats.suitMat}
          />
          <LimbSegment
            start={[sign * 0.142, 0.485, 0.24]}
            end={[sign * 0.130, 0.572, 0.405]}
            radiusStart={0.034}
            radiusEnd={0.026}
            material={mats.suitMat}
          />
          <mesh position={[sign * 0.130, 0.574, 0.410]} material={mats.gloveMat} castShadow>
            <sphereGeometry args={[0.028, 12, 12]} />
          </mesh>
        </group>
      ))}

      {/* Neck & Helmet (hidden in T-Cam / Cockpit camera views) */}
      {!hideDriverHelmet && (
        <>
          <mesh position={[0, 0.595, 0.06]} rotation={[0.18, 0, 0]} material={mats.gloveMat}>
            <cylinderGeometry args={[0.044, 0.052, 0.07, 14]} />
          </mesh>
          <group position={[0, 0.682, 0.095]} rotation={[0.08, 0, 0]}>
            <mesh scale={[0.93, 0.98, 1.1]} material={mats.helmetShellMat} castShadow>
              <sphereGeometry args={[0.098, 24, 20]} />
            </mesh>
            <mesh position={[0, -0.04, 0.042]} rotation={[0.25, 0, 0]} material={mats.helmetShellMat}>
              <boxGeometry args={[0.122, 0.058, 0.1]} />
            </mesh>
            <mesh
              position={[0, 0.008, 0.013]}
              scale={[0.97, 0.96, 1.11]}
              material={mats.visorMat}
            >
              <sphereGeometry
                args={[0.097, 20, 14, Math.PI * 0.14, Math.PI * 0.72, Math.PI * 0.3, Math.PI * 0.27]}
              />
            </mesh>
            <mesh position={[0, 0.088, -0.012]} rotation={[-0.12, 0, 0]} material={mats.tealAccentMat}>
              <boxGeometry args={[0.038, 0.015, 0.135]} />
            </mesh>
          </group>
        </>
      )}
    </group>
  );
};
