import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CollisionSparkBurst } from '../types';

interface CollisionSparksFXProps {
  sparksQueueRef: React.MutableRefObject<CollisionSparkBurst[]>;
}

interface SparkSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

const MAX_SPARKS = 42;

/**
 * Lightweight 1-draw-call pre-allocated orange-white titanium/carbon contact sparks.
 * Zero runtime GC allocations (Mac Safari VRAM & frame-time safe).
 */
export const CollisionSparksFX: React.FC<CollisionSparksFXProps> = ({
  sparksQueueRef,
}) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const cursorRef = useRef(0);

  const slots = useMemo<SparkSlot[]>(
    () =>
      Array.from({ length: MAX_SPARKS }, () => ({
        active: false,
        age: 0,
        life: 0.22,
        x: 0,
        y: -10,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
      })),
    []
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const velDir = useMemo(() => new THREE.Vector3(), []);
  const zAxis = useMemo(() => new THREE.Vector3(0, 0, 1), []);
  const quat = useMemo(() => new THREE.Quaternion(), []);

  const sparkGeo = useMemo(() => new THREE.BoxGeometry(0.015, 0.015, 0.19), []);
  const sparkMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    []
  );

  // Initialize alternating hot white-gold & vivid F1 titanium-skid orange per instance
  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const palette = [
      new THREE.Color('#fff7ed'),
      new THREE.Color('#ff9e2c'),
      new THREE.Color('#ff6b00'),
      new THREE.Color('#fde68a'),
    ];
    for (let i = 0; i < MAX_SPARKS; i++) {
      mesh.setColorAt(i, palette[i % palette.length]);
    }
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  }, []);

  useEffect(() => {
    return () => {
      sparkGeo.dispose();
      sparkMat.dispose();
    };
  }, [sparkGeo, sparkMat]);

  useFrame((_, rawDelta) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const dt = Math.min(rawDelta, 0.05);

    // 1. Drain any newly queued contact spark bursts into ring buffer
    const queue = sparksQueueRef.current;
    while (queue.length > 0) {
      const burst = queue.shift()!;
      const count = Math.round(5 + burst.intensity * 6);
      for (let k = 0; k < count; k++) {
        const slot = slots[cursorRef.current];
        cursorRef.current = (cursorRef.current + 1) % MAX_SPARKS;

        const spreadAngle = (Math.random() - 0.5) * 1.15;
        const cosA = Math.cos(spreadAngle);
        const sinA = Math.sin(spreadAngle);
        const rx = burst.dirX * cosA - burst.dirZ * sinA;
        const rz = burst.dirX * sinA + burst.dirZ * cosA;
        const spd = (5.5 + Math.random() * 9.5) * (0.65 + burst.intensity * 0.55);

        slot.active = true;
        slot.age = 0;
        slot.life = 0.16 + Math.random() * 0.14;
        slot.x = burst.x + (Math.random() - 0.5) * 0.24;
        slot.y = burst.y + Math.random() * 0.14;
        slot.z = burst.z + (Math.random() - 0.5) * 0.24;
        slot.vx = rx * spd + (Math.random() - 0.5) * 2.2;
        slot.vy = 1.1 + Math.random() * 2.6;
        slot.vz = rz * spd + (Math.random() - 0.5) * 2.2;
      }
    }

    // 2. Integrate active sparks & hide inactive ones
    let anyActive = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const s = slots[i];
      if (!s.active) {
        dummy.position.set(0, -50, 0);
        dummy.scale.setScalar(0.0001);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        continue;
      }

      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        dummy.position.set(0, -50, 0);
        dummy.scale.setScalar(0.0001);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        continue;
      }

      anyActive = true;
      s.vy -= 12.5 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;

      // Ground skid bounce
      if (s.y < 0.03) {
        s.y = 0.03;
        s.vy = Math.abs(s.vy) * 0.42;
      }

      const lifeLeft = 1 - s.age / s.life;
      velDir.set(s.vx, s.vy, s.vz);
      if (velDir.lengthSq() > 1e-4) {
        velDir.normalize();
        quat.setFromUnitVectors(zAxis, velDir);
      }

      dummy.position.set(s.x, s.y, s.z);
      dummy.quaternion.copy(quat);
      dummy.scale.set(lifeLeft, lifeLeft, 0.55 + lifeLeft * 1.15);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }

    mesh.visible = anyActive;
    if (anyActive) {
      mesh.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[sparkGeo, sparkMat, MAX_SPARKS]}
      visible={false}
      castShadow={false}
      receiveShadow={false}
      frustumCulled={false}
    />
  );
};
