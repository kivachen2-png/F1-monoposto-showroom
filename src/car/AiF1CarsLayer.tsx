import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import {
  extractF1Gltf,
  ExtractedF1Gltf,
  F1_2026_GLB_PATH,
  SharedCarResources,
  WheelGltfParts,
} from './F1CarModel';
import { AiCarState } from '../types';

// Ensure GLB preload is registered from AI layer as well
useGLTF.preload(F1_2026_GLB_PATH);

interface AiF1CarsLayerProps {
  shared: SharedCarResources;
  aiCars: AiCarState[]; // static roster list for the current race (11 AI teams)
  aiCarsRef: React.MutableRefObject<AiCarState[]>;
}

const AiWheelUnit: React.FC<{
  position: [number, number, number];
  isRear: boolean;
  isLeft: boolean;
  wheelParts: WheelGltfParts;
  liveryMat: THREE.Material;
  shared: SharedCarResources;
  wheelRef: (el: THREE.Group | null) => void;
}> = ({ position, isRear, isLeft, wheelParts, liveryMat, shared, wheelRef }) => {
  const outSign = isLeft ? 1 : -1;
  const halfWidth = isRear ? 0.2025 : 0.1575;
  const ringGeo = isRear ? shared.rearSidewallRingGeo : shared.frontSidewallRingGeo;

  return (
    <group position={position} ref={wheelRef}>
      {wheelParts.tireGeo && (
        <mesh
          geometry={wheelParts.tireGeo}
          material={shared.treadMat}
          castShadow={false}
          receiveShadow={false}
        />
      )}
      {wheelParts.rimGeo && (
        <mesh
          geometry={wheelParts.rimGeo}
          material={shared.rimMat}
          castShadow={false}
          receiveShadow={false}
        />
      )}
      {wheelParts.liveryCoverGeo && (
        <mesh
          geometry={wheelParts.liveryCoverGeo}
          material={liveryMat}
          castShadow={false}
          receiveShadow={false}
        />
      )}
      <mesh
        geometry={ringGeo}
        material={shared.sidewallMat}
        position={[outSign * (halfWidth + 0.0008), 0, 0]}
        rotation={[0, outSign > 0 ? Math.PI / 2 : -Math.PI / 2, 0]}
        castShadow={false}
        receiveShadow={false}
      />
    </group>
  );
};

/**
 * Single Safari-optimized AI F1 car:
 * - Shares the EXACT same BufferGeometry instances from useGLTF('/models/f1_2026.glb') (zero extra geometry VRAM!)
 * - castShadow={false} & receiveShadow={false}
 * - Hides Cockpit_Interior, Steering_Wheel, and Steering_Wheel_Screen
 * - Explicitly disposes custom livery THREE.Texture and material on change/unmount
 */
const AiF1CarUnit: React.FC<{
  index: number;
  liveryUrl: string | null;
  parts: ExtractedF1Gltf;
  shared: SharedCarResources;
  aiCarsRef: React.MutableRefObject<AiCarState[]>;
}> = ({ index, liveryUrl, parts, shared, aiCarsRef }) => {
  const groupRef = useRef<THREE.Group>(null);
  const wheelRefs = useRef<(THREE.Group | null)[]>([null, null, null, null]);
  const ownedTexRef = useRef<THREE.Texture | null>(null);

  const liveryMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        map: shared.blankPrimerTex,
        color: '#ffffff',
        roughness: 0.24,
        metalness: 0.24,
        envMapIntensity: 1.1,
        side: THREE.DoubleSide,
      }),
    [shared.blankPrimerTex]
  );

  useEffect(() => {
    let cancelled = false;

    if (!liveryUrl) {
      const prev = ownedTexRef.current;
      ownedTexRef.current = null;
      liveryMat.map = shared.blankPrimerTex;
      liveryMat.needsUpdate = true;
      if (prev) prev.dispose();
      return;
    }

    const loader = new THREE.TextureLoader();
    loader.load(liveryUrl, (tex) => {
      if (cancelled) {
        tex.dispose();
        return;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      // glTF 2.0 UV convention
      tex.flipY = false;
      tex.anisotropy = 2;
      tex.needsUpdate = true;

      const prev = ownedTexRef.current;
      ownedTexRef.current = tex;
      liveryMat.map = tex;
      liveryMat.needsUpdate = true;
      if (prev && prev !== tex) {
        prev.dispose();
      }
    });

    return () => {
      cancelled = true;
    };
  }, [liveryUrl, liveryMat, shared.blankPrimerTex]);

  useEffect(() => {
    return () => {
      if (ownedTexRef.current) {
        ownedTexRef.current.dispose();
        ownedTexRef.current = null;
      }
      liveryMat.map = null;
      liveryMat.dispose();
    };
  }, [liveryMat]);

  useFrame((_, rawDelta) => {
    const ai = aiCarsRef.current[index];
    if (!ai || !groupRef.current) return;
    groupRef.current.position.set(ai.x, 0, ai.z);
    groupRef.current.rotation.set(0, ai.heading, 0);

    const dt = Math.min(rawDelta, 0.05);
    const omega = ai.speed / 3.6 / 0.358;
    for (let i = 0; i < 4; i++) {
      const w = wheelRefs.current[i];
      if (w) w.rotation.x += omega * dt;
    }
  });

  return (
    <group ref={groupRef}>
      {parts.chassisLiveryGeo && (
        <mesh
          geometry={parts.chassisLiveryGeo}
          material={liveryMat}
          castShadow={false}
          receiveShadow={false}
        />
      )}
      {parts.drsFlapGeo && (
        <mesh
          geometry={parts.drsFlapGeo}
          material={liveryMat}
          position={parts.drsPivotPos}
          castShadow={false}
          receiveShadow={false}
        />
      )}
      {parts.carbonAeroGeo && (
        <mesh
          geometry={parts.carbonAeroGeo}
          material={shared.carbonMat}
          castShadow={false}
          receiveShadow={false}
        />
      )}
      {parts.rainLightGeo && (
        <mesh
          geometry={parts.rainLightGeo}
          material={shared.aiRainLightMat}
          position={parts.rainLightPos}
          castShadow={false}
          receiveShadow={false}
        />
      )}
      {/* Lightweight dark driver helmet silhouette (no Cockpit_Interior / Steering_Wheel / Screen) */}
      <mesh
        geometry={shared.aiCockpitCapGeo}
        material={shared.darkCarbonMat}
        position={[0, 0.68, 0.1]}
        castShadow={false}
        receiveShadow={false}
      />

      <AiWheelUnit
        position={parts.steerFLPos}
        isRear={false}
        isLeft={true}
        wheelParts={parts.wheelFL}
        liveryMat={liveryMat}
        shared={shared}
        wheelRef={(el) => (wheelRefs.current[0] = el)}
      />
      <AiWheelUnit
        position={parts.steerFRPos}
        isRear={false}
        isLeft={false}
        wheelParts={parts.wheelFR}
        liveryMat={liveryMat}
        shared={shared}
        wheelRef={(el) => (wheelRefs.current[1] = el)}
      />
      <AiWheelUnit
        position={parts.wheelRL.position}
        isRear={true}
        isLeft={true}
        wheelParts={parts.wheelRL}
        liveryMat={liveryMat}
        shared={shared}
        wheelRef={(el) => (wheelRefs.current[2] = el)}
      />
      <AiWheelUnit
        position={parts.wheelRR.position}
        isRear={true}
        isLeft={false}
        wheelParts={parts.wheelRR}
        liveryMat={liveryMat}
        shared={shared}
        wheelRef={(el) => (wheelRefs.current[3] = el)}
      />
    </group>
  );
};

/**
 * Renders all 11 AI F1 cars sharing the single cached useGLTF('/models/f1_2026.glb') BufferGeometries.
 */
export const AiF1CarsLayer: React.FC<AiF1CarsLayerProps> = ({
  shared,
  aiCars,
  aiCarsRef,
}) => {
  const gltf = useGLTF(F1_2026_GLB_PATH);
  const parts = useMemo(() => extractF1Gltf(gltf.scene), [gltf.scene]);

  return (
    <group name="ai-f1-cars-layer">
      {aiCars.map((ai, idx) => (
        <AiF1CarUnit
          key={ai.teamId}
          index={idx}
          liveryUrl={ai.liveryUrl}
          parts={parts}
          shared={shared}
          aiCarsRef={aiCarsRef}
        />
      ))}
    </group>
  );
};
