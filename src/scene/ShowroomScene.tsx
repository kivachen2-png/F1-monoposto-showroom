import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  ContactShadows,
  Environment,
  Lightformer,
  OrbitControls,
} from '@react-three/drei';
import {
  Bloom,
  EffectComposer,
  Vignette,
} from '@react-three/postprocessing';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  createSharedCarResources,
  disposeSharedCarResources,
  F1CarModel,
  SharedCarResources,
} from '../car/F1CarModel';
import { AiF1CarsLayer } from '../car/AiF1CarsLayer';
import { createTireSidewallTexture } from '../car/geometryUtils';
import { AeroWindTunnel } from './AeroWindTunnel';
import { WindTunnelFX } from './WindTunnelFX';
import { CollisionSparksFX } from './CollisionSparksFX';
import { TrackCircuitMesh } from '../track/TrackCircuitMesh';
import {
  GamepadRuntimeState,
  pollGamepadInFrame,
} from '../track/gamepadInput';
import {
  pollTiltInFrame,
  TiltRuntimeState,
} from '../track/tiltInput';
import { TeamConfig, wrapTeamIndex } from '../data/teams';
import {
  AiCarState,
  AppMode,
  CAMERA_PRESETS,
  CameraPresetId,
  CollisionSparkBurst,
  TeamLiveryState,
  TelemetryState,
  TireCompound,
  TrackCameraMode,
  TrackCarPose,
  TrackId,
  TrackSessionMode,
} from '../types';

interface ShowroomSceneProps {
  mode: AppMode;
  teams: TeamConfig[];
  virtualIndex: number;
  activeTeam: TeamConfig;
  teamLiveries: Record<string, TeamLiveryState>;
  activePreset: CameraPresetId;
  presetTrigger: number;
  showDriver: boolean;
  tireCompound: TireCompound;
  steerAngleDeg: number;
  windTunnelEnabled: boolean;
  trackRunActive: boolean;
  trackId: TrackId;
  trackSessionMode: TrackSessionMode;
  trackCamMode: TrackCameraMode;
  trackStartLightsLit: number;
  trackPoseRef: React.MutableRefObject<TrackCarPose>;
  collisionSparksRef: React.MutableRefObject<CollisionSparkBurst[]>;
  aiCars: AiCarState[];
  aiCarsRef: React.MutableRefObject<AiCarState[]>;
  captureCanvasRef: React.MutableRefObject<(() => string | null) | null>;
  telemetryRef: React.MutableRefObject<TelemetryState>;
  wasDraggingRef: React.MutableRefObject<boolean>;
  gamepadInputRef: React.MutableRefObject<GamepadRuntimeState>;
  gamepadThrottleBarRef: React.MutableRefObject<HTMLDivElement | null>;
  gamepadBrakeBarRef: React.MutableRefObject<HTMLDivElement | null>;
  tiltInputRef: React.MutableRefObject<TiltRuntimeState>;
  tiltSteerDotRef: React.MutableRefObject<HTMLDivElement | null>;
  onGamepadConnectionChange: (connected: boolean) => void;
  onGamepadToggleDrs: () => void;
  onGamepadToggleGear: () => void;
  onGamepadRestart: () => void;
  onStepTeam: (delta: number) => void;
  onEnterDetail: () => void;
}

/**
 * Exposes synchronous WebGL canvas PNG capture for Photo Mode HD poster export.
 */
const CanvasCaptureBridge: React.FC<{
  captureCanvasRef: React.MutableRefObject<(() => string | null) | null>;
}> = ({ captureCanvasRef }) => {
  const { gl } = useThree();
  useEffect(() => {
    captureCanvasRef.current = () => {
      try {
        return gl.domElement.toDataURL('image/png');
      } catch {
        return null;
      }
    };
    return () => {
      captureCanvasRef.current = null;
    };
  }, [gl, captureCanvasRef]);
  return null;
};

/**
 * Polls `navigator.getGamepads()` and filters gyroscope `tiltInputRef` directly inside R3F `useFrame`
 * (zero per-frame React `setState`), mutating HUD indicator DOM refs directly.
 */
const TrackGamepadPoller: React.FC<{
  trackRunActive: boolean;
  gamepadInputRef: React.MutableRefObject<GamepadRuntimeState>;
  gamepadThrottleBarRef: React.MutableRefObject<HTMLDivElement | null>;
  gamepadBrakeBarRef: React.MutableRefObject<HTMLDivElement | null>;
  tiltInputRef: React.MutableRefObject<TiltRuntimeState>;
  tiltSteerDotRef: React.MutableRefObject<HTMLDivElement | null>;
  onConnectionChange: (connected: boolean) => void;
  onToggleDrs: () => void;
  onToggleGear: () => void;
  onRestart: () => void;
}> = ({
  trackRunActive,
  gamepadInputRef,
  gamepadThrottleBarRef,
  gamepadBrakeBarRef,
  tiltInputRef,
  tiltSteerDotRef,
  onConnectionChange,
  onToggleDrs,
  onToggleGear,
  onRestart,
}) => {
  const callbacksRef = useRef({
    onToggleDrs,
    onToggleGear,
    onRestart,
    onConnectionDetected: onConnectionChange,
  });
  callbacksRef.current.onToggleDrs = onToggleDrs;
  callbacksRef.current.onToggleGear = onToggleGear;
  callbacksRef.current.onRestart = onRestart;
  callbacksRef.current.onConnectionDetected = onConnectionChange;

  useFrame((_, rawDelta) => {
    pollGamepadInFrame(
      gamepadInputRef.current,
      trackRunActive,
      callbacksRef.current
    );
    pollTiltInFrame(tiltInputRef.current, rawDelta);

    if (trackRunActive) {
      const throttleEl = gamepadThrottleBarRef.current;
      if (throttleEl) {
        throttleEl.style.width = `${(gamepadInputRef.current.throttle * 100).toFixed(1)}%`;
      }
      const brakeEl = gamepadBrakeBarRef.current;
      if (brakeEl) {
        brakeEl.style.width = `${(gamepadInputRef.current.brake * 100).toFixed(1)}%`;
      }
      const tiltDotEl = tiltSteerDotRef.current;
      if (tiltDotEl) {
        // Note: +1 = left (-100%), -1 = right (+100%) on horizontal visual gauge
        const offsetPx = (-tiltInputRef.current.steer * 18).toFixed(1);
        tiltDotEl.style.transform = `translateX(${offsetPx}px)`;
      }
    }
  });

  return null;
};

const CAROUSEL_CAM_POS = new THREE.Vector3(0, 1.52, 6.75);
const CAROUSEL_CAM_TARGET = new THREE.Vector3(0, 0.42, -0.15);
const CAROUSEL_CAM_FOV = 36;

/**
 * Dual-mode Camera Controller:
 * - Carousel mode: locked hero Coverflow showcase framing
 * - Detail mode: full 360° free OrbitControls at ALL times (even while accelerating & coasting at 336 km/h!)
 */
const CameraRig: React.FC<{
  mode: AppMode;
  activePreset: CameraPresetId;
  presetTrigger: number;
  trackRunActive: boolean;
  trackCamMode: TrackCameraMode;
  trackPoseRef: React.MutableRefObject<TrackCarPose>;
  telemetryRef: React.MutableRefObject<TelemetryState>;
}> = ({
  mode,
  activePreset,
  presetTrigger,
  trackRunActive,
  trackCamMode,
  trackPoseRef,
  telemetryRef,
}) => {
  const { camera } = useThree();
  const controlsRef = useRef<OrbitControlsImpl>(null);

  const isTransitioning = useRef(true);
  const desiredPos = useRef(CAROUSEL_CAM_POS.clone());
  const desiredTarget = useRef(CAROUSEL_CAM_TARGET.clone());
  const desiredFov = useRef(CAROUSEL_CAM_FOV);
  const chasePosRef = useRef(new THREE.Vector3());
  const chaseLookRef = useRef(new THREE.Vector3());
  const wasChaseActiveRef = useRef(false);
  const chaseYawRef = useRef(0);
  const chaseDistRef = useRef(4.85);
  const chaseHeightRef = useRef(1.66);

  // Sync camera target whenever mode, preset, or Track Run exit changes
  useEffect(() => {
    if (trackRunActive) {
      isTransitioning.current = false;
      return;
    }
    wasChaseActiveRef.current = false;
    if (mode === 'carousel') {
      desiredPos.current.copy(CAROUSEL_CAM_POS);
      desiredTarget.current.copy(CAROUSEL_CAM_TARGET);
      desiredFov.current = CAROUSEL_CAM_FOV;
      isTransitioning.current = true;
      return;
    }

    const preset =
      CAMERA_PRESETS.find((p) => p.id === activePreset) ?? CAMERA_PRESETS[0];
    desiredPos.current.set(...preset.position);
    desiredTarget.current.set(...preset.target);
    desiredFov.current = preset.fov;
    isTransitioning.current = true;
  }, [mode, activePreset, presetTrigger, trackRunActive]);

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const controls = controlsRef.current;
    const persp = camera as THREE.PerspectiveCamera;
    const tel = telemetryRef.current;
    const t = state.clock.elapsedTime;

    // TRACK RUN MODE: smooth rear chase cam OR locked first-person T-Cam cockpit view
    if (trackRunActive) {
      const pose = trackPoseRef.current;
      const sinH = Math.sin(pose.heading);
      const cosH = Math.cos(pose.heading);
      const speedNorm = Math.min(1, tel.speed / 335);

      if (trackCamMode === 'tcam') {
        wasChaseActiveRef.current = false;
        const localEyeZ = 0.05;
        const localLookZ = 2.15;
        const shake = Math.sin(t * 58) * 0.0035 * speedNorm;
        const impact = pose.impactShake || 0;
        const joltLat = impact > 0.001 ? Math.sin(t * 145) * 0.018 * impact : 0;
        const joltVert = impact > 0.001 ? Math.cos(t * 170) * 0.016 * impact : 0;
        camera.position.set(
          pose.x + sinH * localEyeZ - cosH * joltLat,
          0.745 + shake + joltVert,
          pose.z + cosH * localEyeZ + sinH * joltLat
        );
        chaseLookRef.current.set(
          pose.x + sinH * localLookZ,
          0.34 + shake * 0.5 + joltVert * 0.5,
          pose.z + cosH * localLookZ
        );
        camera.lookAt(chaseLookRef.current);
        const targetFov = 62 + speedNorm * 8;
        if (Math.abs(persp.fov - targetFov) > 0.05) {
          persp.fov = THREE.MathUtils.lerp(persp.fov, targetFov, 1 - Math.exp(-dt * 6));
          persp.updateProjectionMatrix();
        }
      } else {
        // Locked compact rear chase camera:
        // Car-relative cylindrical follow eliminates world-space velocity lag so car NEVER shrinks tiny on launch or contact
        const targetDist = 4.85 + speedNorm * 0.45; // strictly 4.85m .. 5.30m
        const targetHeight = 1.66 - speedNorm * 0.08; // smooth height 1.58m .. 1.66m

        const camDx = camera.position.x - pose.x;
        const camDz = camera.position.z - pose.z;
        const horizDistSq = camDx * camDx + camDz * camDz;

        if (!wasChaseActiveRef.current || horizDistSq > 9.5 * 9.5) {
          // Snap immediately behind player on P1..P12 grid spawn, restart, track switch, or cam toggle
          wasChaseActiveRef.current = true;
          chaseYawRef.current = pose.heading;
          chaseDistRef.current = targetDist;
          chaseHeightRef.current = targetHeight;
        } else {
          let yawDiff = pose.heading - chaseYawRef.current;
          while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
          while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
          chaseYawRef.current += yawDiff * (1 - Math.exp(-dt * 10.5));

          const distDamp = 1 - Math.exp(-dt * 8.0);
          chaseDistRef.current = THREE.MathUtils.clamp(
            THREE.MathUtils.lerp(chaseDistRef.current, targetDist, distDamp),
            4.7,
            5.45
          );
          chaseHeightRef.current = THREE.MathUtils.clamp(
            THREE.MathUtils.lerp(chaseHeightRef.current, targetHeight, distDamp),
            1.52,
            1.76
          );
        }

        const sinY = Math.sin(chaseYawRef.current);
        const cosY = Math.cos(chaseYawRef.current);
        const impact = pose.impactShake || 0;
        const joltLat = impact > 0.001 ? Math.sin(t * 140) * 0.042 * impact : 0;
        const joltVert = impact > 0.001 ? Math.cos(t * 165) * 0.032 * impact : 0;

        camera.position.set(
          pose.x - sinY * chaseDistRef.current - cosY * joltLat,
          chaseHeightRef.current + joltVert,
          pose.z - cosY * chaseDistRef.current + sinY * joltLat
        );
        chaseLookRef.current.set(
          pose.x + sinH * 3.8,
          0.56 + joltVert * 0.4,
          pose.z + cosH * 3.8
        );
        camera.lookAt(chaseLookRef.current);

        // Steady compact FOV (45° -> 51° max) so car stays bold and close at all speeds
        const targetFov = 45 + speedNorm * 6;
        if (Math.abs(persp.fov - targetFov) > 0.05) {
          persp.fov = THREE.MathUtils.lerp(persp.fov, targetFov, 1 - Math.exp(-dt * 6));
          persp.updateProjectionMatrix();
        }
      }
      return;
    }

    // Carousel mode: smoothly hold Coverflow camera with subtle living micro-breath
    if (mode === 'carousel') {
      const damp = 1 - Math.exp(-dt * 5.2);
      const breathX = Math.sin(t * 0.45) * 0.08;
      const breathY = Math.cos(t * 0.35) * 0.03;
      chasePosRef.current.set(
        CAROUSEL_CAM_POS.x + breathX,
        CAROUSEL_CAM_POS.y + breathY,
        CAROUSEL_CAM_POS.z
      );
      camera.position.lerp(chasePosRef.current, damp);
      if (controls) {
        controls.target.lerp(CAROUSEL_CAM_TARGET, damp);
        controls.update();
      } else {
        camera.lookAt(CAROUSEL_CAM_TARGET);
      }
      if (Math.abs(persp.fov - CAROUSEL_CAM_FOV) > 0.05) {
        persp.fov = THREE.MathUtils.lerp(persp.fov, CAROUSEL_CAM_FOV, damp);
        persp.updateProjectionMatrix();
      }
      return;
    }

    // Detail mode: NEVER fight OrbitControls during racing or coasting!
    // Only glide when the user explicitly clicked a camera preset, stopping immediately on arrival or drag.
    const speedNorm = Math.min(1, tel.speed / 335);
    const targetFov = desiredFov.current + speedNorm * 10;

    if (isTransitioning.current) {
      const damp = 1 - Math.exp(-dt * 5.2);
      camera.position.lerp(desiredPos.current, damp);
      if (controls) {
        controls.target.lerp(desiredTarget.current, damp);
        controls.update();
      }
      persp.fov = THREE.MathUtils.lerp(persp.fov, targetFov, damp);
      persp.updateProjectionMatrix();

      if (
        camera.position.distanceTo(desiredPos.current) < 0.02 &&
        Math.abs(persp.fov - targetFov) < 0.15
      ) {
        isTransitioning.current = false;
      }
    } else if (Math.abs(persp.fov - targetFov) > 0.05) {
      // Subtle dynamic speed FOV stretch without touching camera position or OrbitControls
      persp.fov = THREE.MathUtils.lerp(
        persp.fov,
        targetFov,
        1 - Math.exp(-dt * 5)
      );
      persp.updateProjectionMatrix();
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={mode === 'detail' && !trackRunActive}
      enableDamping
      dampingFactor={0.06}
      enablePan={true}
      panSpeed={0.6}
      rotateSpeed={0.72}
      zoomSpeed={1.1}
      minDistance={0.65}
      maxDistance={18}
      maxPolarAngle={Math.PI * 0.492}
      onStart={() => {
        isTransitioning.current = false;
      }}
    />
  );
};

/**
 * Procedural radial-gradient alphaMap so the showroom floor fades seamlessly
 * into the dark backdrop with zero hard horizon edge.
 */
function createFloorAlphaMap(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, size * 0.08, c, c, size * 0.48);
  grad.addColorStop(0.0, '#ffffff');
  grad.addColorStop(0.28, '#f0f0f0');
  grad.addColorStop(0.55, '#666666');
  grad.addColorStop(0.80, '#141414');
  grad.addColorStop(1.0, '#000000');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Smoothly interpolated team-colored studio lighting & seamless radial-faded floor.
 */
const TeamAtmosphereRig: React.FC<{
  activeTeam: TeamConfig;
  trackRunActive: boolean;
  trackPoseRef: React.MutableRefObject<TrackCarPose>;
  telemetryRef: React.MutableRefObject<TelemetryState>;
}> = ({ activeTeam, trackRunActive, trackPoseRef, telemetryRef }) => {
  const lightFollowRef = useRef<THREE.Group>(null);
  const keyLightRef = useRef<THREE.SpotLight>(null);
  const keyTargetRef = useRef<THREE.Object3D>(null);
  const rimLightRef = useRef<THREE.SpotLight>(null);
  const rimTargetRef = useRef<THREE.Object3D>(null);
  const fillLightRef = useRef<THREE.DirectionalLight>(null);
  const fillRightLightRef = useRef<THREE.DirectionalLight>(null);
  const accentPointRef = useRef<THREE.PointLight>(null);
  const floorMatRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const ringMatRef = useRef<THREE.MeshBasicMaterial>(null);

  useEffect(() => {
    if (keyLightRef.current && keyTargetRef.current) {
      keyLightRef.current.target = keyTargetRef.current;
    }
    if (rimLightRef.current && rimTargetRef.current) {
      rimLightRef.current.target = rimTargetRef.current;
    }
  }, []);

  const floorAlphaMap = useMemo(() => createFloorAlphaMap(), []);
  useEffect(() => () => floorAlphaMap.dispose(), [floorAlphaMap]);

  // Reusable target colors (zero per-frame allocations)
  const targetColors = useMemo(
    () => ({
      key: new THREE.Color(),
      rim: new THREE.Color(),
      fill: new THREE.Color(),
      accent: new THREE.Color(),
      floor: new THREE.Color(),
    }),
    []
  );

  useEffect(() => {
    targetColors.key.set(activeTeam.keyColor);
    targetColors.rim.set(activeTeam.rimColor);
    targetColors.fill.set(activeTeam.fillColor);
    targetColors.accent.set(activeTeam.accentHex);
    // Deepen base floor tint so it stays moody obsidian with spotlight + team accent glow only
    targetColors.floor.set(activeTeam.floorTint).multiplyScalar(0.52);
  }, [activeTeam, targetColors]);

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const alpha = 1 - Math.exp(-dt * 5.0);

    if (lightFollowRef.current) {
      if (trackRunActive) {
        lightFollowRef.current.position.set(
          trackPoseRef.current.x,
          0,
          trackPoseRef.current.z
        );
        // Align follow-rig with car heading in Track Run so elevated stadium lights always illuminate
        // from above/behind and never shine low head-on into the T-Cam nose/Halo specular reflection angle
        lightFollowRef.current.rotation.y = trackPoseRef.current.heading;
      } else {
        lightFollowRef.current.position.set(0, 0, 0);
        lightFollowRef.current.rotation.y = 0;
      }
    }
    if (keyLightRef.current) {
      keyLightRef.current.color.lerp(targetColors.key, alpha);
      const targetKeyIntensity = trackRunActive
        ? activeTeam.keyIntensity * 5.2
        : activeTeam.keyIntensity * 18;
      keyLightRef.current.intensity = THREE.MathUtils.lerp(
        keyLightRef.current.intensity,
        targetKeyIntensity,
        alpha
      );
      if (trackRunActive) {
        keyLightRef.current.position.set(4.8, 10.6, -3.2);
      } else {
        keyLightRef.current.position.set(5.5, 8.2, 6.0);
      }
    }
    if (rimLightRef.current) {
      rimLightRef.current.color.lerp(targetColors.rim, alpha);
      const targetRimIntensity = trackRunActive
        ? activeTeam.rimIntensity * 3.4
        : activeTeam.rimIntensity * 8.5;
      rimLightRef.current.intensity = THREE.MathUtils.lerp(
        rimLightRef.current.intensity,
        targetRimIntensity,
        alpha
      );
      if (trackRunActive) {
        rimLightRef.current.position.set(0.0, 8.8, -7.6);
      } else {
        rimLightRef.current.position.set(0.0, 5.8, -7.2);
      }
    }
    if (fillLightRef.current) {
      fillLightRef.current.intensity = THREE.MathUtils.lerp(
        fillLightRef.current.intensity,
        trackRunActive ? 0.62 : 1.55,
        alpha
      );
      if (trackRunActive) {
        fillLightRef.current.position.set(-6.5, 9.4, -2.8);
      } else {
        fillLightRef.current.position.set(-6.5, 2.6, 1.5);
      }
    }
    if (fillRightLightRef.current) {
      fillRightLightRef.current.intensity = THREE.MathUtils.lerp(
        fillRightLightRef.current.intensity,
        trackRunActive ? 0.48 : 1.15,
        alpha
      );
      if (trackRunActive) {
        fillRightLightRef.current.position.set(6.5, 9.2, -3.2);
      } else {
        fillRightLightRef.current.position.set(6.5, 2.4, -1.2);
      }
    }
    if (accentPointRef.current) {
      accentPointRef.current.color.lerp(targetColors.accent, alpha);
      accentPointRef.current.intensity = THREE.MathUtils.lerp(
        accentPointRef.current.intensity,
        trackRunActive ? 0.22 : 1.6,
        alpha
      );
      accentPointRef.current.distance = trackRunActive ? 4.8 : 7.5;
      if (trackRunActive) {
        accentPointRef.current.position.set(0, 2.6, -4.6);
      } else {
        accentPointRef.current.position.set(0, 0.75, -3.1);
      }
    }
    if (floorMatRef.current) {
      floorMatRef.current.color.lerp(targetColors.floor, alpha);
    }
    if (ringMatRef.current) {
      ringMatRef.current.color.lerp(targetColors.accent, alpha);
      const speedNorm = telemetryRef.current.speed / 335;
      const pulse = 0.32 + Math.sin(state.clock.elapsedTime * 1.8) * 0.06;
      ringMatRef.current.opacity = pulse + speedNorm * 0.45;
    }
  });

  return (
    <>
      <ambientLight intensity={trackRunActive ? 0.42 : 0.48} color="#e2ebf8" />
      <hemisphereLight args={['#f4f7fb', '#1d222c', trackRunActive ? 0.36 : 0.42]} />
      <group ref={lightFollowRef}>
        <object3D ref={keyTargetRef} position={[0, 0.45, 0]} />
        <object3D ref={rimTargetRef} position={[0, 0.45, 0]} />
        <spotLight
          ref={keyLightRef}
          position={[5.5, 8.2, 6.0]}
          angle={0.46}
          penumbra={0.85}
          intensity={activeTeam.keyIntensity * 18}
          color={activeTeam.keyColor}
          castShadow={!trackRunActive}
          shadow-mapSize={[1024, 1024]}
          shadow-bias={-0.00025}
        />
        {/* High rear rim accent (moved behind car so it highlights top ridges without tinting side livery graphics) */}
        <spotLight
          ref={rimLightRef}
          position={[0.0, 5.8, -7.2]}
          angle={0.52}
          penumbra={0.92}
          intensity={activeTeam.rimIntensity * 8.5}
          color={activeTeam.rimColor}
        />
        {/* Balanced neutral studio side softbox fills on BOTH -X and +X flanks so side logos & rainbow wheel covers pop like P1 */}
        <directionalLight
          ref={fillLightRef}
          position={[-6.5, 2.6, 1.5]}
          intensity={1.55}
          color="#f4f7fc"
        />
        <directionalLight
          ref={fillRightLightRef}
          position={[6.5, 2.4, -1.2]}
          intensity={1.15}
          color="#eef3fa"
        />
        <pointLight
          ref={accentPointRef}
          position={[0, 0.75, -3.1]}
          intensity={1.6}
          distance={7.5}
          color={activeTeam.accentHex}
        />
      </group>

      {/* Seamless radial-faded dark obsidian studio floor (hidden during Track Run) */}
      {!trackRunActive && (
        <group position={[0, 0, 0]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[28, 28]} />
            <meshPhysicalMaterial
              ref={floorMatRef}
              color="#07090d"
              alphaMap={floorAlphaMap}
              transparent
              depthWrite={false}
              metalness={0.86}
              roughness={0.26}
              clearcoat={0.55}
              clearcoatRoughness={0.22}
              envMapIntensity={0.68}
            />
          </mesh>

          {/* Glowing architectural ring beneath center hero car */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0.1]}>
            <ringGeometry args={[3.42, 3.455, 96]} />
            <meshBasicMaterial
              ref={ringMatRef}
              color={activeTeam.accentHex}
              transparent
              opacity={0.34}
              toneMapped={false}
            />
          </mesh>

          <ContactShadows
            position={[0, 0.004, 0]}
            opacity={0.82}
            scale={11}
            blur={1.85}
            far={2.6}
            resolution={256}
            frames={1}
            color="#000000"
          />
        </group>
      )}
    </>
  );
};

/**
 * Single animated slot inside the infinite 12-team Coverflow.
 */
const CoverflowCarSlot: React.FC<{
  vSlot: number;
  isCenter: boolean;
  mode: AppMode;
  shared: SharedCarResources;
  livery: TeamLiveryState;
  showDriver: boolean;
  hideDriverHelmet: boolean;
  steerAngleDeg: number;
  trackRunActive: boolean;
  trackPoseRef: React.MutableRefObject<TrackCarPose>;
  smoothScrollRef: React.MutableRefObject<number>;
  detailBlendRef: React.MutableRefObject<number>;
  telemetryRef: React.MutableRefObject<TelemetryState>;
  wasDraggingRef: React.MutableRefObject<boolean>;
  onClick: () => void;
}> = ({
  vSlot,
  isCenter,
  mode,
  shared,
  livery,
  showDriver,
  hideDriverHelmet,
  steerAngleDeg,
  trackRunActive,
  trackPoseRef,
  smoothScrollRef,
  detailBlendRef,
  telemetryRef,
  wasDraggingRef,
  onClick,
}) => {
  const groupRef = useRef<THREE.Group>(null);

  // Compute initial brightness from distance (center=1.0, neighbors=0.45, far=0.22)
  const brightness = isCenter ? 1.0 : 0.44;

  useFrame((state) => {
    const g = groupRef.current;
    if (!g) return;

    // During Track Run, center car moves freely along the 3D F1 circuit
    if (trackRunActive && isCenter) {
      const pose = trackPoseRef.current;
      g.position.set(pose.x, 0, pose.z);
      g.scale.setScalar(1.0);
      g.rotation.set(0, pose.heading, pose.bodyRoll);
      g.visible = true;
      return;
    }

    const d = vSlot - smoothScrollRef.current;
    const absD = Math.abs(d);
    const signD = Math.sign(d);
    const blend = detailBlendRef.current; // 0 = carousel, 1 = detail

    // Coverflow scale: center=1.0, ±1=0.58, ±2=0.36
    let cfScale = 1.0;
    if (absD <= 1) {
      cfScale = THREE.MathUtils.lerp(1.0, 0.58, absD);
    } else {
      cfScale = THREE.MathUtils.lerp(0.58, 0.36, Math.min(1, absD - 1));
    }

    // Coverflow X / Z placement
    const cfX =
      absD <= 1
        ? d * 3.85
        : signD * (3.85 + (absD - 1) * 2.55);
    const cfZ = 0.25 - Math.min(absD, 2.2) * 1.65;

    // Gentle living showcase angle for center car; angled inward for side cars
    const sway = isCenter ? Math.sin(state.clock.elapsedTime * 0.55) * 0.085 : 0;
    const cfRotY = Math.PI * 0.20 + sway - THREE.MathUtils.clamp(d, -1.5, 1.5) * 0.32;

    if (isCenter) {
      // Smoothly transition from Coverflow center pose -> exact origin (0,0,0) in Detail Mode
      g.position.set(
        THREE.MathUtils.lerp(cfX, 0, blend),
        0,
        THREE.MathUtils.lerp(cfZ, 0, blend)
      );
      const s = THREE.MathUtils.lerp(cfScale, 1.0, blend);
      g.scale.setScalar(s);
      g.rotation.set(0, THREE.MathUtils.lerp(cfRotY, 0, blend), 0);
      g.visible = true;
    } else {
      // Side cars smoothly slide outward & scale down to 0 when entering Detail Mode
      const fadeOut = Math.max(0, 1 - blend * 1.25);
      g.position.set(
        cfX + signD * blend * 3.2,
        0,
        cfZ - blend * 2.2
      );
      g.scale.setScalar(Math.max(0.001, cfScale * fadeOut));
      g.rotation.y = cfRotY;
      g.visible = fadeOut > 0.02;
    }
  });

  return (
    <group
      ref={groupRef}
      onClick={(e) => {
        if (mode !== 'carousel') return;
        if (wasDraggingRef.current) return;
        e.stopPropagation();
        onClick();
      }}
      onPointerOver={() => {
        if (mode === 'carousel') {
          document.body.style.cursor = 'pointer';
        }
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
      }}
    >
      <F1CarModel
        shared={shared}
        liveryUrl={livery.url}
        paintFinish={livery.finish}
        showDriver={showDriver}
        hideDriverHelmet={hideDriverHelmet}
        steerAngleDeg={isCenter && mode === 'detail' ? steerAngleDeg : 0}
        trackRunActive={trackRunActive && isCenter}
        trackPoseRef={trackPoseRef}
        telemetryRef={telemetryRef}
        isFocused={isCenter}
        brightness={brightness}
      />
    </group>
  );
};

/**
 * Orchestrates shared BufferGeometry pool & renders ONLY 3–5 visible cars in Carousel Mode
 * (and only 1 car once settled in Detail Mode).
 */
const CarouselStage: React.FC<{
  mode: AppMode;
  teams: TeamConfig[];
  virtualIndex: number;
  teamLiveries: Record<string, TeamLiveryState>;
  showDriver: boolean;
  activePreset: CameraPresetId;
  tireCompound: TireCompound;
  steerAngleDeg: number;
  trackRunActive: boolean;
  trackSessionMode: TrackSessionMode;
  trackCamMode: TrackCameraMode;
  trackPoseRef: React.MutableRefObject<TrackCarPose>;
  aiCars: AiCarState[];
  aiCarsRef: React.MutableRefObject<AiCarState[]>;
  telemetryRef: React.MutableRefObject<TelemetryState>;
  wasDraggingRef: React.MutableRefObject<boolean>;
  onStepTeam: (delta: number) => void;
  onEnterDetail: () => void;
}> = ({
  mode,
  teams,
  virtualIndex,
  teamLiveries,
  showDriver,
  activePreset,
  tireCompound,
  steerAngleDeg,
  trackRunActive,
  trackSessionMode,
  trackCamMode,
  trackPoseRef,
  aiCars,
  aiCarsRef,
  telemetryRef,
  wasDraggingRef,
  onStepTeam,
  onEnterDetail,
}) => {
  // Single shared BufferGeometry + Texture + Base Material pool across all cars!
  const shared = useMemo(() => createSharedCarResources(), []);
  useEffect(() => () => disposeSharedCarResources(shared), [shared]);

  // Swap Pirelli tire compound sidewall texture reactively & dispose the old one immediately
  const activeCompoundRef = useRef<TireCompound>('soft');
  useEffect(() => {
    if (activeCompoundRef.current === tireCompound) return;
    activeCompoundRef.current = tireCompound;
    const nextTex = createTireSidewallTexture(tireCompound);
    const prevTex = shared.tireSidewallTex;
    shared.tireSidewallTex = nextTex;
    shared.sidewallMat.map = nextTex;
    shared.sidewallMat.needsUpdate = true;
    prevTex.dispose();
  }, [tireCompound, shared]);

  const smoothScrollRef = useRef(virtualIndex);
  const detailBlendRef = useRef(mode === 'detail' ? 1 : 0);
  const [showSideCars, setShowSideCars] = useState(mode === 'carousel');

  useEffect(() => {
    if (mode === 'carousel') {
      setShowSideCars(true);
    } else {
      // Unmount side cars after their ~320ms fade-out transition completes
      const timer = window.setTimeout(() => setShowSideCars(false), 360);
      return () => window.clearTimeout(timer);
    }
  }, [mode]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const scrollDamp = 1 - Math.exp(-dt * 8.5);
    smoothScrollRef.current = THREE.MathUtils.lerp(
      smoothScrollRef.current,
      virtualIndex,
      scrollDamp
    );

    const targetBlend = mode === 'detail' ? 1 : 0;
    const blendDamp = 1 - Math.exp(-dt * 6.5);
    detailBlendRef.current = THREE.MathUtils.lerp(
      detailBlendRef.current,
      targetBlend,
      blendDamp
    );
  });

  // Dynamic Coverflow visible slots adapted to teams.length (1..20+)
  const visibleSlots = !showSideCars || teams.length <= 1
    ? [virtualIndex]
    : teams.length === 2
    ? [virtualIndex - 1, virtualIndex, virtualIndex + 1]
    : [
        virtualIndex - 2,
        virtualIndex - 1,
        virtualIndex,
        virtualIndex + 1,
        virtualIndex + 2,
      ];

  return (
    <group name="f1-coverflow-stage">
      {visibleSlots.map((vSlot) => {
        const team = teams[wrapTeamIndex(vSlot, teams.length)] ?? teams[0];
        const rawLivery = teamLiveries[team.id] ?? {
          url: null,
          name: '素车白底（待上传涂装）',
          finish: 'gloss',
        };
        const slotDist = Math.abs(vSlot - virtualIndex);
        // Safari VRAM protection (up to 20 teams): ONLY center & immediate ±1 neighbors load high-res livery textures;
        // outer ±2 dimmed silhouettes reuse shared blankPrimerTex material with 0 extra texture memory!
        const livery =
          slotDist <= 1
            ? rawLivery
            : { ...rawLivery, url: null };
        const isCenter = vSlot === virtualIndex;
        return (
          <CoverflowCarSlot
            key={vSlot}
            vSlot={vSlot}
            isCenter={isCenter}
            mode={mode}
            shared={shared}
            livery={livery}
            showDriver={showDriver}
            hideDriverHelmet={
              (mode === 'detail' &&
                (activePreset === 'cockpit' || activePreset === 'tcam')) ||
              (trackRunActive && trackCamMode === 'tcam')
            }
            steerAngleDeg={steerAngleDeg}
            trackRunActive={trackRunActive}
            trackPoseRef={trackPoseRef}
            smoothScrollRef={smoothScrollRef}
            detailBlendRef={detailBlendRef}
            telemetryRef={telemetryRef}
            wasDraggingRef={wasDraggingRef}
            onClick={() => {
              if (isCenter) {
                onEnterDetail();
              } else {
                onStepTeam(vSlot - virtualIndex);
              }
            }}
          />
        );
      })}

      {/* Lightweight Merged AI F1 Cars (up to 23 AI cars) with session-cached livery textures */}
      <AiF1CarsLayer
        shared={shared}
        trackRunActive={trackRunActive}
        aiCars={trackSessionMode === 'race' ? aiCars : []}
        aiCarsRef={aiCarsRef}
      />
    </group>
  );
};

export const ShowroomScene: React.FC<ShowroomSceneProps> = ({
  mode,
  teams,
  virtualIndex,
  activeTeam,
  teamLiveries,
  activePreset,
  presetTrigger,
  showDriver,
  tireCompound,
  steerAngleDeg,
  windTunnelEnabled,
  trackRunActive,
  trackId,
  trackSessionMode,
  trackCamMode,
  trackStartLightsLit,
  trackPoseRef,
  collisionSparksRef,
  aiCars,
  aiCarsRef,
  captureCanvasRef,
  telemetryRef,
  wasDraggingRef,
  gamepadInputRef,
  gamepadThrottleBarRef,
  gamepadBrakeBarRef,
  tiltInputRef,
  tiltSteerDotRef,
  onGamepadConnectionChange,
  onGamepadToggleDrs,
  onGamepadToggleGear,
  onGamepadRestart,
  onStepTeam,
  onEnterDetail,
}) => {
  return (
    <Canvas
      shadows
      dpr={[1, 1.5]}
      camera={{ position: [0, 1.52, 6.75], fov: 36, near: 0.02, far: 3600 }}
      gl={{
        antialias: true,
        preserveDrawingBuffer: true,
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.12,
        powerPreference: 'high-performance',
      }}
      className="w-full h-full"
    >
      <CanvasCaptureBridge captureCanvasRef={captureCanvasRef} />
      <TrackGamepadPoller
        trackRunActive={trackRunActive}
        gamepadInputRef={gamepadInputRef}
        gamepadThrottleBarRef={gamepadThrottleBarRef}
        gamepadBrakeBarRef={gamepadBrakeBarRef}
        tiltInputRef={tiltInputRef}
        tiltSteerDotRef={tiltSteerDotRef}
        onConnectionChange={onGamepadConnectionChange}
        onToggleDrs={onGamepadToggleDrs}
        onToggleGear={onGamepadToggleGear}
        onRestart={onGamepadRestart}
      />
      {/* Dynamic Smoothly-Interpolated Team Studio Lighting & Floor */}
      <TeamAtmosphereRig
        activeTeam={activeTeam}
        trackRunActive={trackRunActive}
        trackPoseRef={trackPoseRef}
        telemetryRef={telemetryRef}
      />

      {/* Minimalist Complementary-Color Dual-Line F1 Circuit + 3D Carbon Starting Gantry */}
      {trackRunActive && (
        <>
          <TrackCircuitMesh
            trackId={trackId}
            sessionMode={trackSessionMode}
            gridCarCount={1 + aiCars.length}
            teamAccentHex={activeTeam.accentHex}
            startLightsLit={trackStartLightsLit}
            trackPoseRef={trackPoseRef}
          />
          <CollisionSparksFX sparksQueueRef={collisionSparksRef} />
        </>
      )}

      {/* Procedural Studio HDRI Reflection Environment (resolution=256, frames=1 for Safari) */}
      <Environment resolution={256} frames={1}>
        <Lightformer
          form="rect"
          intensity={3.6}
          color="#ffffff"
          position={[0, 6.5, 0.5]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[2.6, 11, 1]}
        />
        <Lightformer
          form="rect"
          intensity={2.4}
          color="#e2e8f0"
          position={[7.5, 2.2, 0]}
          rotation={[0, -Math.PI / 2, 0]}
          scale={[10, 1.4, 1]}
        />
        <Lightformer
          form="rect"
          intensity={2.0}
          color="#cbd5e1"
          position={[-7.5, 2.4, 0.5]}
          rotation={[0, Math.PI / 2, 0]}
          scale={[10, 1.4, 1]}
        />
        <Lightformer
          form="rect"
          intensity={1.5}
          color="#ffffff"
          position={[0, 1.8, 8.5]}
          rotation={[0, Math.PI, 0]}
          scale={[7, 2.2, 1]}
        />
        <Lightformer
          form="ring"
          intensity={2.0}
          color="#ffffff"
          position={[0, 3.2, -8.5]}
          rotation={[0, 0, 0]}
          scale={4.5}
        />
      </Environment>

      {/* Infinite Dynamic-Team Coverflow & Single-Car Detail Stage */}
      <React.Suspense fallback={null}>
        <CarouselStage
          mode={mode}
          teams={teams}
          virtualIndex={virtualIndex}
          teamLiveries={teamLiveries}
          showDriver={showDriver}
          activePreset={activePreset}
          tireCompound={tireCompound}
          steerAngleDeg={steerAngleDeg}
          trackRunActive={trackRunActive}
          trackSessionMode={trackSessionMode}
          trackCamMode={trackCamMode}
          trackPoseRef={trackPoseRef}
          aiCars={aiCars}
          aiCarsRef={aiCarsRef}
          telemetryRef={telemetryRef}
          wasDraggingRef={wasDraggingRef}
          onStepTeam={onStepTeam}
          onEnterDetail={onEnterDetail}
        />
      </React.Suspense>

      {/* CFD Aero Wind Tunnel & Speed Streaks (Showroom / TRACK LAB only; hidden during Track Run) */}
      {!trackRunActive && (
        <>
          <AeroWindTunnel
            enabled={mode === 'detail' && windTunnelEnabled}
            accentColor={activeTeam.accentHex}
            telemetryRef={telemetryRef}
          />
          <WindTunnelFX
            telemetryRef={telemetryRef}
            accentColor={activeTeam.accentHex}
          />
        </>
      )}

      {/* Dual-mode + Track Run Camera Rig */}
      <CameraRig
        mode={mode}
        activePreset={activePreset}
        presetTrigger={presetTrigger}
        trackRunActive={trackRunActive}
        trackCamMode={trackCamMode}
        trackPoseRef={trackPoseRef}
        telemetryRef={telemetryRef}
      />

      {/* Cinema Post-Processing (multisampling=0 for Safari VRAM safety; higher threshold & softer bloom in Track Run to prevent nose/Halo specular blowout) */}
      <EffectComposer multisampling={0}>
        <Bloom
          mipmapBlur
          luminanceThreshold={trackRunActive ? 1.26 : 0.92}
          luminanceSmoothing={trackRunActive ? 0.2 : 0.025}
          intensity={trackRunActive ? 0.38 : 0.85}
          radius={trackRunActive ? 0.5 : 0.62}
        />
        <Vignette eskil={false} offset={0.22} darkness={0.58} />
      </EffectComposer>
    </Canvas>
  );
};
