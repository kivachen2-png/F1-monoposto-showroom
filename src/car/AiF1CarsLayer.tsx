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
  trackRunActive: boolean;
  aiCars: AiCarState[]; // static roster list for the current race (up to 11 or 23 AI cars)
  aiCarsRef: React.MutableRefObject<AiCarState[]>;
}

/**
 * Safari-safe Livery Texture & Material Cache scoped to a TRACK RUN session:
 * - Deduplicates THREE.Texture & THREE.MeshStandardMaterial by livery `id` (`liveryKey`) AND `liveryUrl`
 *   so two teammates sharing the same livery NEVER upload duplicate textures into WebGL VRAM,
 *   and race restarts / 12<->24 car switches reuse already-uploaded GPU textures instantly.
 * - Disposes all cached textures & materials in one unified cleanup when exiting TRACK RUN.
 */
class AiLiverySessionCache {
  private texByKey = new Map<string, THREE.Texture>();
  private texByUrl = new Map<string, THREE.Texture>();
  private matByKey = new Map<string, THREE.MeshStandardMaterial>();
  private inFlightByUrl = new Map<string, Set<(tex: THREE.Texture) => void>>();
  private primerMat: THREE.MeshStandardMaterial | null = null;
  private disposed = false;

  private createBaseLiveryMaterial(
    initialMap: THREE.Texture
  ): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      map: initialMap,
      color: '#ffffff',
      roughness: 0.24,
      metalness: 0.24,
      envMapIntensity: 1.1,
      side: THREE.DoubleSide,
    });
  }

  getMaterial(
    liveryKey: string | null,
    liveryUrl: string | null,
    blankPrimerTex: THREE.Texture
  ): THREE.MeshStandardMaterial {
    if (!liveryUrl) {
      if (!this.primerMat) {
        this.primerMat = this.createBaseLiveryMaterial(blankPrimerTex);
      }
      return this.primerMat;
    }

    const cacheKey = liveryKey || liveryUrl;
    const existingMat = this.matByKey.get(cacheKey);
    if (existingMat) {
      return existingMat;
    }

    // Check if texture is already uploaded under either `cacheKey` or `liveryUrl`
    const existingTex =
      this.texByKey.get(cacheKey) ?? this.texByUrl.get(liveryUrl) ?? null;

    if (existingTex) {
      this.texByKey.set(cacheKey, existingTex);
      const mat = this.createBaseLiveryMaterial(existingTex);
      this.matByKey.set(cacheKey, mat);
      return mat;
    }

    const mat = this.createBaseLiveryMaterial(blankPrimerTex);
    this.matByKey.set(cacheKey, mat);

    const applyTex = (tex: THREE.Texture) => {
      if (this.disposed) return;
      this.texByKey.set(cacheKey, tex);
      mat.map = tex;
      mat.needsUpdate = true;
    };

    const waiting = this.inFlightByUrl.get(liveryUrl);
    if (waiting) {
      waiting.add(applyTex);
      return mat;
    }

    const subscribers = new Set<(tex: THREE.Texture) => void>([applyTex]);
    this.inFlightByUrl.set(liveryUrl, subscribers);

    const loader = new THREE.TextureLoader();
    loader.load(
      liveryUrl,
      (tex) => {
        this.inFlightByUrl.delete(liveryUrl);
        if (this.disposed) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        // glTF 2.0 UV convention
        tex.flipY = false;
        tex.anisotropy = 2;
        tex.needsUpdate = true;

        this.texByUrl.set(liveryUrl, tex);
        subscribers.forEach((cb) => cb(tex));
      },
      undefined,
      () => {
        this.inFlightByUrl.delete(liveryUrl);
      }
    );

    return mat;
  }

  disposeAll(): void {
    this.disposed = true;
    this.inFlightByUrl.clear();

    for (const mat of this.matByKey.values()) {
      mat.map = null;
      mat.dispose();
    }
    this.matByKey.clear();

    if (this.primerMat) {
      this.primerMat.map = null;
      this.primerMat.dispose();
      this.primerMat = null;
    }

    const uniqueTextures = new Set<THREE.Texture>([
      ...this.texByUrl.values(),
      ...this.texByKey.values(),
    ]);
    for (const tex of uniqueTextures) {
      tex.dispose();
    }
    this.texByUrl.clear();
    this.texByKey.clear();
  }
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
 * - Shares deduplicated THREE.Texture & THREE.MeshStandardMaterial from AiLiverySessionCache by livery id/URL
 * - castShadow={false} & receiveShadow={false}
 * - Hides Cockpit_Interior, Steering_Wheel, Steering_Wheel_Screen, and particle effects
 */
const AiF1CarUnit: React.FC<{
  index: number;
  liveryMat: THREE.Material;
  parts: ExtractedF1Gltf;
  shared: SharedCarResources;
  aiCarsRef: React.MutableRefObject<AiCarState[]>;
}> = ({ index, liveryMat, parts, shared, aiCarsRef }) => {
  const groupRef = useRef<THREE.Group>(null);
  const wheelRefs = useRef<(THREE.Group | null)[]>([null, null, null, null]);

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
 * Renders up to 23 AI F1 cars sharing:
 * 1) Single cached useGLTF('/models/f1_2026.glb') BufferGeometries
 * 2) Single deduplicated AiLiverySessionCache (keyed by livery id & URL), unified .dispose() on TRACK RUN exit
 */
export const AiF1CarsLayer: React.FC<AiF1CarsLayerProps> = ({
  shared,
  trackRunActive,
  aiCars,
  aiCarsRef,
}) => {
  const gltf = useGLTF(F1_2026_GLB_PATH);
  const parts = useMemo(() => extractF1Gltf(gltf.scene), [gltf.scene]);

  const cacheRef = useRef<AiLiverySessionCache | null>(null);
  if (!cacheRef.current && trackRunActive) {
    cacheRef.current = new AiLiverySessionCache();
  }

  // Unified disposal of ALL cached AI livery textures & materials when exiting TRACK RUN or unmounting
  useEffect(() => {
    if (!trackRunActive && cacheRef.current) {
      cacheRef.current.disposeAll();
      cacheRef.current = null;
    }
  }, [trackRunActive]);

  useEffect(() => {
    return () => {
      if (cacheRef.current) {
        cacheRef.current.disposeAll();
        cacheRef.current = null;
      }
    };
  }, []);

  if (!trackRunActive || aiCars.length === 0 || !cacheRef.current) {
    return null;
  }

  const cache = cacheRef.current;

  return (
    <group name="ai-f1-cars-layer">
      {aiCars.map((ai, idx) => {
        const liveryMat = cache.getMaterial(
          ai.liveryKey,
          ai.liveryUrl,
          shared.blankPrimerTex
        );
        return (
          <AiF1CarUnit
            key={ai.id}
            index={idx}
            liveryMat={liveryMat}
            parts={parts}
            shared={shared}
            aiCarsRef={aiCarsRef}
          />
        );
      })}
    </group>
  );
};
