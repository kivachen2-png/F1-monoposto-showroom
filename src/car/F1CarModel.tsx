import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { DriverFigure, SteeringWheelScreenMesh } from './CockpitInterior';
import {
  createBlankPrimerTexture,
  createCarbonTexture,
  createTireSidewallTexture,
} from './geometryUtils';
import {
  PAINT_FINISHES,
  PaintFinish,
  TelemetryState,
  TrackCarPose,
} from '../types';

export const F1_2026_GLB_PATH = '/models/f1_2026.glb';

// Preload the high-precision Blender 2026 F1 GLB model once into global cache
useGLTF.preload(F1_2026_GLB_PATH);

export interface SubMeshPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  matName: string;
}

export interface WheelGltfParts {
  position: [number, number, number];
  tireGeo: THREE.BufferGeometry | null;
  rimGeo: THREE.BufferGeometry | null;
  liveryCoverGeo: THREE.BufferGeometry | null;
}

export interface ExtractedF1Gltf {
  chassisLiveryGeo: THREE.BufferGeometry | null;
  carbonAeroGeo: THREE.BufferGeometry | null;
  drsFlapGeo: THREE.BufferGeometry | null;
  drsPivotPos: [number, number, number];
  rainLightGeo: THREE.BufferGeometry | null;
  rainLightPos: [number, number, number];
  cockpitParts: SubMeshPart[];
  steeringWheelPos: [number, number, number];
  steeringWheelQuat: THREE.Quaternion;
  steeringWheelParts: SubMeshPart[];
  steeringScreenGeo: THREE.BufferGeometry | null;
  steeringScreenPos: [number, number, number];
  steerFLPos: [number, number, number];
  steerFRPos: [number, number, number];
  wheelFL: WheelGltfParts;
  wheelFR: WheelGltfParts;
  wheelRL: WheelGltfParts;
  wheelRR: WheelGltfParts;
}

function toVec3Tuple(v: THREE.Vector3 | undefined, fallback: [number, number, number]): [number, number, number] {
  return v ? [v.x, v.y, v.z] : fallback;
}

function collectDirectSubMeshes(
  node: THREE.Object3D | undefined,
  excludeNames: Set<string> = new Set()
): SubMeshPart[] {
  if (!node) return [];
  const parts: SubMeshPart[] = [];

  const visit = (obj: THREE.Object3D) => {
    if (obj !== node && excludeNames.has(obj.name)) return;
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      parts.push({
        geometry: m.geometry,
        material: mat,
        matName: mat?.name ?? '',
      });
    }
    for (const child of obj.children) {
      visit(child);
    }
  };

  visit(node);
  return parts;
}

function extractWheelParts(
  wheelNode: THREE.Object3D | undefined,
  fallbackPos: [number, number, number]
): WheelGltfParts {
  const parts = collectDirectSubMeshes(wheelNode);
  let tireGeo: THREE.BufferGeometry | null = null;
  let rimGeo: THREE.BufferGeometry | null = null;
  let liveryCoverGeo: THREE.BufferGeometry | null = null;

  for (const p of parts) {
    if (p.matName === 'Tire') tireGeo = p.geometry;
    else if (p.matName === 'Rim') rimGeo = p.geometry;
    else if (p.matName === 'Livery') liveryCoverGeo = p.geometry;
  }

  return {
    position: toVec3Tuple(wheelNode?.position, fallbackPos),
    tireGeo,
    rimGeo,
    liveryCoverGeo,
  };
}

function findNodeCaseInsensitive(
  root: THREE.Object3D,
  targetName: string
): THREE.Object3D | undefined {
  const exact = root.getObjectByName(targetName);
  if (exact) return exact;
  const lower = targetName.toLowerCase();
  let found: THREE.Object3D | undefined;
  root.traverse((obj) => {
    if (!found && obj.name.toLowerCase() === lower) {
      found = obj;
    }
  });
  return found;
}

/**
 * Extract shared BufferGeometry references & node pivots from the cached useGLTF scene
 * without duplicating or cloning any BufferGeometry buffers in GPU VRAM.
 */
export function extractF1Gltf(scene: THREE.Object3D): ExtractedF1Gltf {
  const chassisNode = findNodeCaseInsensitive(scene, 'Chassis_Livery');
  const carbonNode = findNodeCaseInsensitive(scene, 'Carbon_Aero');
  const drsNode = findNodeCaseInsensitive(scene, 'DRS_Flap');
  const rainNode = findNodeCaseInsensitive(scene, 'Rain_Light');
  const cockpitNode = findNodeCaseInsensitive(scene, 'Cockpit_Interior');
  const steerWheelNode = findNodeCaseInsensitive(scene, 'Steering_Wheel');
  const screenNode = findNodeCaseInsensitive(scene, 'Steering_Wheel_Screen');
  const steerFLNode = findNodeCaseInsensitive(scene, 'Steer_FL');
  const steerFRNode = findNodeCaseInsensitive(scene, 'Steer_FR');
  const wheelFLNode = findNodeCaseInsensitive(scene, 'Wheel_FL');
  const wheelFRNode = findNodeCaseInsensitive(scene, 'Wheel_FR');
  const wheelRLNode = findNodeCaseInsensitive(scene, 'Wheel_RL');
  const wheelRRNode = findNodeCaseInsensitive(scene, 'Wheel_RR');

  const chassisParts = collectDirectSubMeshes(chassisNode);
  const carbonParts = collectDirectSubMeshes(carbonNode);
  const drsParts = collectDirectSubMeshes(drsNode);
  const rainParts = collectDirectSubMeshes(rainNode);
  const screenParts = collectDirectSubMeshes(screenNode);

  return {
    chassisLiveryGeo: chassisParts[0]?.geometry ?? null,
    carbonAeroGeo: carbonParts[0]?.geometry ?? null,
    drsFlapGeo: drsParts[0]?.geometry ?? null,
    drsPivotPos: toVec3Tuple(drsNode?.position, [0, 0.883327, -2.536572]),
    rainLightGeo: rainParts[0]?.geometry ?? null,
    rainLightPos: toVec3Tuple(rainNode?.position, [0, 0.276616, -2.118286]),
    cockpitParts: collectDirectSubMeshes(cockpitNode),
    steeringWheelPos: toVec3Tuple(steerWheelNode?.position, [0, 0.576283, 0.410345]),
    steeringWheelQuat: steerWheelNode
      ? steerWheelNode.quaternion.clone()
      : new THREE.Quaternion(0.1045285, 0, 0, 0.994522),
    steeringWheelParts: collectDirectSubMeshes(
      steerWheelNode,
      new Set(['Steering_Wheel_Screen'])
    ),
    steeringScreenGeo: screenParts[0]?.geometry ?? null,
    steeringScreenPos: toVec3Tuple(screenNode?.position, [0, 0, 0]),
    steerFLPos: toVec3Tuple(steerFLNode?.position, [0.7925, 0.348, 1.7]),
    steerFRPos: toVec3Tuple(steerFRNode?.position, [-0.7925, 0.348, 1.7]),
    wheelFL: extractWheelParts(wheelFLNode, [0, 0, 0]),
    wheelFR: extractWheelParts(wheelFRNode, [0, 0, 0]),
    wheelRL: extractWheelParts(wheelRLNode, [0.7475, 0.355, -1.7]),
    wheelRR: extractWheelParts(wheelRRNode, [-0.7475, 0.355, -1.7]),
  };
}

/**
 * Shared immutable texture, auxiliary ring/rotor geometry, and base material pool so all visible cars
 * in the 12-team Coverflow and 12-car Grand Prix share a SINGLE pool (Mac Safari VRAM safe).
 */
export interface SharedCarResources {
  carbonTex: THREE.CanvasTexture;
  tireSidewallTex: THREE.CanvasTexture;
  blankPrimerTex: THREE.CanvasTexture;
  carbonMat: THREE.MeshPhysicalMaterial;
  darkCarbonMat: THREE.MeshStandardMaterial;
  treadMat: THREE.MeshStandardMaterial;
  sidewallMat: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshStandardMaterial;
  frontSidewallRingGeo: THREE.RingGeometry;
  rearSidewallRingGeo: THREE.RingGeometry;
  brakeDiscGeo: THREE.CylinderGeometry;
  exhaustPipeGeo: THREE.CylinderGeometry;
  exhaustCoreGeo: THREE.CylinderGeometry;
  exhaustMetalMat: THREE.MeshStandardMaterial;
  aiRainLightMat: THREE.MeshStandardMaterial;
  aiCockpitCapGeo: THREE.SphereGeometry;
}

export function createSharedCarResources(): SharedCarResources {
  const carbonTex = createCarbonTexture();
  const tireSidewallTex = createTireSidewallTexture();
  const blankPrimerTex = createBlankPrimerTexture();

  const carbonMat = new THREE.MeshPhysicalMaterial({
    map: carbonTex,
    color: '#1b1f26',
    roughness: 0.42,
    metalness: 0.14,
    clearcoat: 0.35,
    clearcoatRoughness: 0.25,
    envMapIntensity: 1.0,
    side: THREE.DoubleSide,
  });

  const darkCarbonMat = new THREE.MeshStandardMaterial({
    map: carbonTex,
    color: '#111419',
    roughness: 0.58,
    metalness: 0.12,
  });

  const treadMat = new THREE.MeshStandardMaterial({
    color: '#15171c',
    roughness: 0.84,
    metalness: 0.03,
    envMapIntensity: 0.55,
  });

  const sidewallMat = new THREE.MeshStandardMaterial({
    map: tireSidewallTex,
    roughness: 0.72,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const rimMat = new THREE.MeshStandardMaterial({
    color: '#525864',
    roughness: 0.3,
    metalness: 0.88,
    side: THREE.DoubleSide,
  });

  // Exact planar sidewall ring dimensions matching f1_2026.glb front & rear tires
  const frontSidewallRingGeo = new THREE.RingGeometry(0.218, 0.298, 48);
  const rearSidewallRingGeo = new THREE.RingGeometry(0.222, 0.304, 48);
  const brakeDiscGeo = new THREE.CylinderGeometry(0.176, 0.176, 0.032, 20);
  const exhaustPipeGeo = new THREE.CylinderGeometry(0.044, 0.048, 0.11, 18);
  const exhaustCoreGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.018, 16);
  const exhaustMetalMat = new THREE.MeshStandardMaterial({
    color: '#5c636e',
    metalness: 0.92,
    roughness: 0.28,
  });
  const aiRainLightMat = new THREE.MeshStandardMaterial({
    color: '#ff1a1a',
    emissive: '#ff0018',
    emissiveIntensity: 1.6,
    toneMapped: false,
  });
  const aiCockpitCapGeo = new THREE.SphereGeometry(0.115, 10, 8);

  return {
    carbonTex,
    tireSidewallTex,
    blankPrimerTex,
    carbonMat,
    darkCarbonMat,
    treadMat,
    sidewallMat,
    rimMat,
    frontSidewallRingGeo,
    rearSidewallRingGeo,
    brakeDiscGeo,
    exhaustPipeGeo,
    exhaustCoreGeo,
    exhaustMetalMat,
    aiRainLightMat,
    aiCockpitCapGeo,
  };
}

export function disposeSharedCarResources(res: SharedCarResources): void {
  res.carbonTex.dispose();
  res.tireSidewallTex.dispose();
  res.blankPrimerTex.dispose();
  res.carbonMat.dispose();
  res.darkCarbonMat.dispose();
  res.treadMat.dispose();
  res.sidewallMat.dispose();
  res.rimMat.dispose();
  res.frontSidewallRingGeo.dispose();
  res.rearSidewallRingGeo.dispose();
  res.brakeDiscGeo.dispose();
  res.exhaustPipeGeo.dispose();
  res.exhaustCoreGeo.dispose();
  res.exhaustMetalMat.dispose();
  res.aiRainLightMat.dispose();
  res.aiCockpitCapGeo.dispose();
}

export interface F1CarModelProps {
  shared: SharedCarResources;
  liveryUrl: string | null;
  paintFinish: PaintFinish;
  showDriver: boolean;
  hideDriverHelmet?: boolean;
  steerAngleDeg?: number;
  trackRunActive?: boolean;
  trackPoseRef?: React.MutableRefObject<TrackCarPose>;
  telemetryRef: React.MutableRefObject<TelemetryState>;
  /** Full detail (Steering_Wheel_Screen OLED, castShadow, telemetry animations) for center/detail car */
  isFocused?: boolean;
  /** Brightness multiplier (1.0 for center hero, ~0.44 for dimmed side Coverflow cars) */
  brightness?: number;
}

const GltfWheelAssembly: React.FC<{
  position: [number, number, number];
  isRear: boolean;
  isLeft: boolean;
  wheelParts: WheelGltfParts;
  liveryMaterial: THREE.Material;
  shared: SharedCarResources;
  brakeGlowMat: THREE.Material;
  castShadow: boolean;
  steerRef?: (el: THREE.Group | null) => void;
  wheelRef: (el: THREE.Group | null) => void;
}> = ({
  position,
  isRear,
  isLeft,
  wheelParts,
  liveryMaterial,
  shared,
  brakeGlowMat,
  castShadow,
  steerRef,
  wheelRef,
}) => {
  // In f1_2026.glb: +X is Left (FL/RL), -X is Right (FR/RR)
  const outSign = isLeft ? 1 : -1;
  const halfWidth = isRear ? 0.2025 : 0.1575;
  const ringGeo = isRear ? shared.rearSidewallRingGeo : shared.frontSidewallRingGeo;
  const brakeOffset = isRear ? -outSign * 0.172 : -outSign * 0.132;

  return (
    <group position={position} ref={steerRef}>
      {/* Rotating tire + alloy rim + livery wheel cover + Pirelli compound sidewalls */}
      <group ref={wheelRef}>
        {wheelParts.tireGeo && (
          <mesh
            geometry={wheelParts.tireGeo}
            material={shared.treadMat}
            castShadow={castShadow}
            receiveShadow={castShadow}
          />
        )}
        {wheelParts.rimGeo && (
          <mesh
            geometry={wheelParts.rimGeo}
            material={shared.rimMat}
            castShadow={castShadow}
          />
        )}
        {wheelParts.liveryCoverGeo && (
          <mesh
            geometry={wheelParts.liveryCoverGeo}
            material={liveryMaterial}
            castShadow={castShadow}
          />
        )}

        {/* Outer Pirelli compound sidewall ring (Soft / Medium / Hard / Inter / Wet) */}
        <mesh
          geometry={ringGeo}
          material={shared.sidewallMat}
          position={[outSign * (halfWidth + 0.0008), 0, 0]}
          rotation={[0, outSign > 0 ? Math.PI / 2 : -Math.PI / 2, 0]}
        />
        {/* Inner Pirelli compound sidewall ring */}
        <mesh
          geometry={ringGeo}
          material={shared.sidewallMat}
          position={[-outSign * (halfWidth + 0.0008), 0, 0]}
          rotation={[0, outSign > 0 ? -Math.PI / 2 : Math.PI / 2, 0]}
        />
      </group>

      {/* Non-rotating glowing high-temp carbon-ceramic brake rotor visible through inner rim annulus */}
      <mesh
        geometry={shared.brakeDiscGeo}
        material={brakeGlowMat}
        position={[brakeOffset, 0, 0]}
        rotation={[0, 0, Math.PI / 2]}
      />
    </group>
  );
};

export const F1CarModel: React.FC<F1CarModelProps> = ({
  shared,
  liveryUrl,
  paintFinish,
  showDriver,
  hideDriverHelmet = false,
  steerAngleDeg = 0,
  trackRunActive = false,
  trackPoseRef,
  telemetryRef,
  isFocused = true,
  brightness = 1.0,
}) => {
  const gltf = useGLTF(F1_2026_GLB_PATH);
  const parts = useMemo(() => extractF1Gltf(gltf.scene), [gltf.scene]);

  const carRootRef = useRef<THREE.Group>(null);
  const drsGroupRef = useRef<THREE.Group>(null);
  const steeringWheelSpinRef = useRef<THREE.Group>(null);
  const wheelRefs = useRef<(THREE.Group | null)[]>([null, null, null, null]);
  const frontSteerRefs = useRef<(THREE.Group | null)[]>([null, null]);
  const backfireGroupRef = useRef<THREE.Group>(null);
  const backfireOuterMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const backfireInnerMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const vortexMatRefs = useRef<(THREE.MeshBasicMaterial | null)[]>([null, null]);
  const vortexMeshRefs = useRef<(THREE.Mesh | null)[]>([null, null]);

  // Per-car brake disc thermal glow material (disposed on unmount)
  const brakeGlowMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#201816',
        emissive: '#ff3800',
        emissiveIntensity: 0,
        roughness: 0.45,
        metalness: 0.6,
        toneMapped: false,
      }),
    []
  );

  // Per-car FIA rear flashing rain light material (disposed on unmount)
  const rainLightMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ff1a1a',
        emissive: '#ff0018',
        emissiveIntensity: isFocused ? 0.8 : 0.25,
        roughness: 0.3,
        metalness: 0.0,
        toneMapped: false,
      }),
    []
  );

  // Per-car exhaust inner thermal glow material (disposed on unmount)
  const exhaustGlowMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#1a0a05',
        emissive: '#ff4d12',
        emissiveIntensity: 0.2,
        toneMapped: false,
      }),
    []
  );

  useEffect(() => {
    return () => {
      brakeGlowMat.dispose();
      rainLightMat.dispose();
      exhaustGlowMat.dispose();
    };
  }, [brakeGlowMat, rainLightMat, exhaustGlowMat]);

  const { blankPrimerTex, carbonMat } = shared;

  // Per-car livery material supporting Gloss / Matte / Metallic finishes (disposed on unmount)
  const liveryMat = useMemo(() => {
    const finish = PAINT_FINISHES[paintFinish];
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(brightness, brightness, brightness),
      map: blankPrimerTex,
      roughness: finish.roughness,
      metalness: finish.metalness,
      clearcoat: finish.clearcoat,
      clearcoatRoughness: finish.clearcoatRoughness,
      envMapIntensity: finish.envMapIntensity * brightness,
      side: THREE.DoubleSide,
    });
  }, []);

  useEffect(() => {
    const finish = PAINT_FINISHES[paintFinish];
    liveryMat.roughness = finish.roughness;
    liveryMat.metalness = finish.metalness;
    liveryMat.clearcoat = finish.clearcoat;
    liveryMat.clearcoatRoughness = finish.clearcoatRoughness;
    liveryMat.envMapIntensity = finish.envMapIntensity * brightness;
    liveryMat.color.setRGB(brightness, brightness, brightness);
    liveryMat.needsUpdate = true;
  }, [paintFinish, brightness, liveryMat]);

  // Track custom-loaded livery texture (explicitly dispose old THREE.Texture on switch/upload/unmount)
  const ownedLiveryTexRef = useRef<THREE.Texture | null>(null);

  useEffect(() => {
    let cancelled = false;

    if (!liveryUrl) {
      const prev = ownedLiveryTexRef.current;
      ownedLiveryTexRef.current = null;
      liveryMat.map = blankPrimerTex;
      liveryMat.needsUpdate = true;
      if (prev) prev.dispose();
      return;
    }

    const startLoad = () => {
      const loader = new THREE.TextureLoader();
      loader.load(liveryUrl, (tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        // CRITICAL: glTF 2.0 UV origin is top-left (flipY = false), keeping all sponsor text upright!
        tex.flipY = false;
        tex.anisotropy = isFocused ? 8 : 2;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;

        const prev = ownedLiveryTexRef.current;
        ownedLiveryTexRef.current = tex;
        liveryMat.map = tex;
        liveryMat.needsUpdate = true;
        if (prev && prev !== tex) {
          prev.dispose();
        }
      });
    };

    // Immediate load for center/focused car; slight 110ms debounce on side neighbors so rapid scrolling
    // across 20 teams never decodes/uploads transient high-res textures in MacBook Air Safari VRAM
    let timerId: number | null = null;
    if (isFocused) {
      startLoad();
    } else {
      timerId = window.setTimeout(startLoad, 110);
    }

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [liveryUrl, isFocused, liveryMat, blankPrimerTex]);

  useEffect(() => {
    return () => {
      if (ownedLiveryTexRef.current) {
        ownedLiveryTexRef.current.dispose();
        ownedLiveryTexRef.current = null;
      }
      liveryMat.map = null;
      liveryMat.dispose();
    };
  }, [liveryMat]);

  // Dynamic real-time animation loop (active for focused hero/detail/track car)
  useFrame((state, rawDelta) => {
    if (!isFocused) {
      if (drsGroupRef.current && drsGroupRef.current.rotation.x !== 0) {
        drsGroupRef.current.rotation.x = 0;
      }
      return;
    }
    const dt = Math.min(rawDelta, 0.05);
    const t = state.clock.elapsedTime;
    const tel = telemetryRef.current;

    // 1. 4-Wheel rolling rotation (front r=0.3558m, rear r=0.3628m)
    const speedMs = tel.speed / 3.6;
    const dirSign = tel.isReversing ? -1 : 1;
    const frontOmega = (speedMs / 0.3558) * dirSign;
    const rearOmega = (speedMs / 0.3628) * dirSign;
    for (let i = 0; i < 4; i++) {
      const w = wheelRefs.current[i];
      if (w) {
        w.rotation.x += (i < 2 ? frontOmega : rearOmega) * dt;
      }
    }

    // 2. Smooth front-wheel steering (Steer_FL & Steer_FR) + Steering_Wheel rotation
    const liveSteerDeg =
      trackRunActive && trackPoseRef
        ? trackPoseRef.current.steerAngleDeg
        : tel.isRacing || tel.speed > 15
        ? 0
        : steerAngleDeg;
    const targetSteerRad = THREE.MathUtils.degToRad(liveSteerDeg);
    const steerLerp = 1 - Math.exp(-dt * 14);

    for (let i = 0; i < 2; i++) {
      const sg = frontSteerRefs.current[i];
      if (sg) {
        sg.rotation.y = THREE.MathUtils.lerp(sg.rotation.y, targetSteerRad, steerLerp);
      }
    }

    if (steeringWheelSpinRef.current) {
      // Right turn => liveSteerDeg < 0 => targetWheelZ > 0 => rotates top (+Y) toward -X (Right = Clockwise from driver POV)
      const targetWheelZ = THREE.MathUtils.degToRad(-liveSteerDeg * 2.4);
      steeringWheelSpinRef.current.rotation.z = THREE.MathUtils.lerp(
        steeringWheelSpinRef.current.rotation.z,
        targetWheelZ,
        steerLerp
      );
    }

    // 3. Glowing orange-red carbon-ceramic brake discs on high-speed decel
    brakeGlowMat.emissiveIntensity = tel.brakingHeat * 5.2;

    // 4. Exhaust thermal glow + brief blue-purple backfire flame on lift-off & downshifts
    const exhaustHeat = tel.throttle * (0.4 + (tel.rpm / 15000) * 0.8);
    exhaustGlowMat.emissiveIntensity = exhaustHeat * 2.6;

    if (backfireGroupRef.current && backfireOuterMatRef.current && backfireInnerMatRef.current) {
      const bf = tel.backfireFlash;
      if (bf > 0.03) {
        backfireGroupRef.current.visible = true;
        const flicker = 0.78 + Math.sin(t * 95) * 0.22;
        const scaleLen = (0.55 + bf * 1.15) * flicker;
        const scaleRad = 0.65 + bf * 0.55;
        backfireGroupRef.current.scale.set(scaleRad, scaleRad, scaleLen);
        backfireOuterMatRef.current.opacity = Math.min(0.95, bf * 0.9 * flicker);
        backfireInnerMatRef.current.opacity = Math.min(1.0, bf * 1.1 * flicker);
      } else {
        backfireGroupRef.current.visible = false;
      }
    }

    // 5. High-speed white rear wingtip vortex trails (calibrated to f1_2026.glb endplate tips [±0.495, 0.892, -2.60])
    const vortexStrength =
      Math.max(0, Math.min(1, (tel.speed - 165) / 160)) * (1 - tel.drsOpen * 0.35);
    for (let i = 0; i < 2; i++) {
      const vm = vortexMeshRefs.current[i];
      const vmat = vortexMatRefs.current[i];
      if (!vm || !vmat) continue;
      if (vortexStrength > 0.02) {
        vm.visible = true;
        vmat.opacity = vortexStrength * (0.28 + Math.sin(t * 24 + i * 2) * 0.05);
        vm.scale.set(1, 0.6 + vortexStrength * 0.9, 1);
      } else {
        vm.visible = false;
      }
    }

    // 6. DRS_Flap rotation around rear trailing-edge pivot [0, 0.8833, -2.5366]
    // Closed (0): rests flush downward; Open (1): -0.30 rad (~17.2 deg) flattens flap nearly parallel to ground below endplate top (0.896m)
    if (drsGroupRef.current) {
      const targetAngle = -tel.drsOpen * 0.3;
      drsGroupRef.current.rotation.x = THREE.MathUtils.lerp(
        drsGroupRef.current.rotation.x,
        targetAngle,
        1 - Math.exp(-dt * 12)
      );
    }

    // 7. Rain_Light FIA strobe / idle breathing glow
    if (tel.isRacing || tel.speed > 45) {
      const strobe = Math.sin(t * 28) > 0 ? 1 : 0.12;
      rainLightMat.emissiveIntensity = 0.6 + strobe * 4.8;
    } else {
      rainLightMat.emissiveIntensity = 0.55 + Math.sin(t * 2.4) * 0.25;
    }

    // 8. Subtle aerodynamic downforce squat & high-RPM micro-vibration
    if (carRootRef.current) {
      const speedNorm = tel.speed / 335;
      const squat = -speedNorm * 0.014;
      const vibe = speedNorm > 0.05 ? Math.sin(t * 68) * 0.002 * speedNorm : 0;
      carRootRef.current.position.y = squat + vibe;
      carRootRef.current.rotation.z =
        speedNorm > 0.05 ? Math.sin(t * 42) * 0.0016 * speedNorm : 0;
    }
  });

  const shadow = isFocused;

  return (
    <group ref={carRootRef} name="f1-2026-car">
      {/* 1. Chassis_Livery (Monoposto UV-mapped bodywork, wings, halo, mirrors) */}
      {parts.chassisLiveryGeo && (
        <mesh
          geometry={parts.chassisLiveryGeo}
          material={liveryMat}
          castShadow={shadow}
          receiveShadow={shadow}
        />
      )}

      {/* 2. Carbon_Aero (Floor, diffuser, wishbone suspension, brake ducts, rear pylon) */}
      {parts.carbonAeroGeo && (
        <mesh
          geometry={parts.carbonAeroGeo}
          material={carbonMat}
          castShadow={shadow}
          receiveShadow={shadow}
        />
      )}

      {/* 3. DRS_Flap (Pivoted around rear trailing edge [0, 0.8833, -2.5366]) */}
      {parts.drsFlapGeo && (
        <group ref={drsGroupRef} position={parts.drsPivotPos}>
          <mesh
            geometry={parts.drsFlapGeo}
            material={liveryMat}
            castShadow={shadow}
            receiveShadow={shadow}
          />
        </group>
      )}

      {/* 4. Rain_Light (FIA rear LED rain light at [0, 0.2766, -2.1183]) */}
      {parts.rainLightGeo && (
        <mesh
          geometry={parts.rainLightGeo}
          material={rainLightMat}
          position={parts.rainLightPos}
          castShadow={false}
        />
      )}

      {/* 5. Cockpit_Interior (Shared GLB meshes; full shadow + optional driver on focused car) */}
      <group name="cockpit-interior-group">
        {parts.cockpitParts.map((part, idx) => (
          <mesh
            key={`cockpit-prim-${idx}`}
            geometry={part.geometry}
            material={part.material}
            castShadow={shadow}
            receiveShadow={shadow}
          />
        ))}
        {isFocused && showDriver && (
          <DriverFigure carbonMat={carbonMat} hideDriverHelmet={hideDriverHelmet} />
        )}
      </group>

      {/* 6. Steering_Wheel + Live Emissive OLED Steering_Wheel_Screen */}
      <group
        position={parts.steeringWheelPos}
        quaternion={parts.steeringWheelQuat}
      >
        <group ref={steeringWheelSpinRef}>
          {parts.steeringWheelParts.map((part, idx) => (
            <mesh
              key={`sw-prim-${idx}`}
              geometry={part.geometry}
              material={part.material}
              castShadow={shadow}
            />
          ))}
          {isFocused && parts.steeringScreenGeo && (
            <SteeringWheelScreenMesh
              geometry={parts.steeringScreenGeo}
              position={parts.steeringScreenPos}
              telemetryRef={telemetryRef}
            />
          )}
        </group>
      </group>

      {/* 7. Central Exhaust Tailpipe, Thermal Core & Backfire Flame (calibrated above Rain_Light) */}
      <mesh
        geometry={shared.exhaustPipeGeo}
        material={shared.exhaustMetalMat}
        position={[0, 0.415, -2.08]}
        rotation={[Math.PI / 2, 0, 0]}
      />
      <mesh
        geometry={shared.exhaustCoreGeo}
        material={exhaustGlowMat}
        position={[0, 0.415, -2.138]}
        rotation={[Math.PI / 2, 0, 0]}
      />

      {isFocused && (
        <group ref={backfireGroupRef} position={[0, 0.415, -2.155]} visible={false}>
          <mesh position={[0, 0, -0.18]} rotation={[-Math.PI / 2, 0, 0]}>
            <coneGeometry args={[0.052, 0.42, 12, 1, true]} />
            <meshBasicMaterial
              ref={backfireOuterMatRef}
              color="#9333ea"
              transparent
              opacity={0}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[0, 0, -0.12]} rotation={[-Math.PI / 2, 0, 0]}>
            <coneGeometry args={[0.03, 0.28, 10, 1, true]} />
            <meshBasicMaterial
              ref={backfireInnerMatRef}
              color="#93c5fd"
              transparent
              opacity={0}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        </group>
      )}

      {/* 8. High-Speed White Rear Wingtip Vortex Trails (anchored at [±0.495, 0.892, -2.60]) */}
      {isFocused &&
        ([-1, 1] as const).map((sign, idx) => (
          <mesh
            key={`wingtip-vortex-${sign}`}
            ref={(el) => (vortexMeshRefs.current[idx] = el)}
            position={[sign * 0.495, 0.892, -3.725]}
            rotation={[Math.PI / 2, 0, 0]}
            visible={false}
          >
            <cylinderGeometry args={[0.004, 0.022, 2.25, 8, 1, true]} />
            <meshBasicMaterial
              ref={(el) => (vortexMatRefs.current[idx] = el)}
              color="#e2f1ff"
              transparent
              opacity={0}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        ))}

      {/* 9. 4 Wheels (3.400m wheelbase: z=+1.700 front with Steer_FL/Steer_FR, z=-1.700 rear) */}
      <GltfWheelAssembly
        position={parts.steerFLPos}
        isRear={false}
        isLeft={true}
        wheelParts={parts.wheelFL}
        liveryMaterial={liveryMat}
        shared={shared}
        brakeGlowMat={brakeGlowMat}
        castShadow={shadow}
        steerRef={(el) => (frontSteerRefs.current[0] = el)}
        wheelRef={(el) => (wheelRefs.current[0] = el)}
      />
      <GltfWheelAssembly
        position={parts.steerFRPos}
        isRear={false}
        isLeft={false}
        wheelParts={parts.wheelFR}
        liveryMaterial={liveryMat}
        shared={shared}
        brakeGlowMat={brakeGlowMat}
        castShadow={shadow}
        steerRef={(el) => (frontSteerRefs.current[1] = el)}
        wheelRef={(el) => (wheelRefs.current[1] = el)}
      />
      <GltfWheelAssembly
        position={parts.wheelRL.position}
        isRear={true}
        isLeft={true}
        wheelParts={parts.wheelRL}
        liveryMaterial={liveryMat}
        shared={shared}
        brakeGlowMat={brakeGlowMat}
        castShadow={shadow}
        wheelRef={(el) => (wheelRefs.current[2] = el)}
      />
      <GltfWheelAssembly
        position={parts.wheelRR.position}
        isRear={true}
        isLeft={false}
        wheelParts={parts.wheelRR}
        liveryMaterial={liveryMat}
        shared={shared}
        brakeGlowMat={brakeGlowMat}
        castShadow={shadow}
        wheelRef={(el) => (wheelRefs.current[3] = el)}
      />
    </group>
  );
};
