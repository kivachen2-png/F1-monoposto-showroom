import React, { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { TelemetryState } from '../types';

interface WindTunnelFXProps {
  telemetryRef: React.MutableRefObject<TelemetryState>;
  accentColor: string;
}

interface StreakData {
  x: number;
  y: number;
  z: number;
  speedMul: number;
  baseLen: number;
  thickness: number;
}

const STREAK_COUNT = 130;

/**
 * High-speed aerodynamic wind-tunnel streak lines that whip past the car
 * during HOLD TO RACE mode, scaling in length and brightness with speed.
 */
export const WindTunnelFX: React.FC<WindTunnelFXProps> = ({
  telemetryRef,
  accentColor,
}) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);

  const dummy = useMemo(() => new THREE.Object3D(), []);

  const streaks = useMemo<StreakData[]>(() => {
    const arr: StreakData[] = [];
    for (let i = 0; i < STREAK_COUNT; i++) {
      // Distribute in an aerodynamic cylinder around the car, keeping center clear
      const angle = Math.random() * Math.PI * 1.15 - Math.PI * 0.075;
      const radius = 1.25 + Math.random() * 4.8;
      const x = Math.cos(angle) * radius * (Math.random() > 0.5 ? 1 : -1);
      const y = 0.06 + Math.abs(Math.sin(angle)) * radius * 0.55;
      const z = (Math.random() - 0.5) * 28;
      arr.push({
        x,
        y,
        z,
        speedMul: 0.75 + Math.random() * 0.7,
        baseLen: 0.6 + Math.random() * 1.8,
        thickness: 0.006 + Math.random() * 0.011,
      });
    }
    return arr;
  }, []);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const mesh = meshRef.current;
    const mat = matRef.current;
    if (!mesh || !mat) return;

    const speed = telemetryRef.current.speed;
    const speedNorm = Math.min(1, Math.max(0, (speed - 25) / 300));

    if (speedNorm <= 0.005) {
      mesh.visible = false;
      return;
    }

    mesh.visible = true;
    mat.opacity = speedNorm * 0.72;

    const flowVel = (speed / 3.6) * 0.65;

    for (let i = 0; i < STREAK_COUNT; i++) {
      const s = streaks[i];
      // Move from +Z (front) toward -Z (rear)
      s.z -= flowVel * s.speedMul * dt;
      if (s.z < -14) {
        s.z = 14 + Math.random() * 4;
      }

      const stretch = s.baseLen * (0.4 + speedNorm * 2.8);
      dummy.position.set(s.x, s.y, s.z);
      dummy.scale.set(s.thickness, s.thickness, stretch);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, STREAK_COUNT]}
      visible={false}
      frustumCulled={false}
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial
        ref={matRef}
        color={accentColor}
        transparent
        opacity={0}
        blending={THREE.AdditiveBlending}
        depthWrite={false}
        toneMapped={false}
      />
    </instancedMesh>
  );
};
