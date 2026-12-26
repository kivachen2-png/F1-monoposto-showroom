import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { TelemetryState } from '../types';

interface AeroWindTunnelProps {
  enabled: boolean;
  accentColor: string;
  telemetryRef: React.MutableRefObject<TelemetryState>;
}

interface StreamlineDef {
  closedCurve: THREE.CatmullRomCurve3;
  openCurve: THREE.CatmullRomCurve3;
  speedMul: number;
  phaseOffset: number;
}

const PARTICLES_PER_LINE = 10;

function buildStreamlines(): StreamlineDef[] {
  const specs: {
    closed: [number, number, number][];
    open: [number, number, number][];
    speedMul: number;
  }[] = [];

  // 1. Center & upper Halo/airbox -> Rear Wing DRS slot streamlines (calibrated to 0.970m f1_2026.glb)
  for (const x of [-0.22, -0.09, 0.0, 0.09, 0.22]) {
    const absX = Math.abs(x);
    specs.push({
      closed: [
        [x, 0.25 + absX * 0.14, 3.8],
        [x, 0.30 + absX * 0.11, 2.7],
        [x * 1.1, 0.58, 1.35],
        [x * 1.15, 0.87 - absX * 0.22, 0.42],
        [x * 1.05, 0.99 - absX * 0.26, -0.28],
        [x * 0.95, 0.80 - absX * 0.12, -1.30],
        [x * 1.1, 0.91, -2.42],
        [x * 1.18, 1.28, -3.20], // Steep upwash when DRS is closed
        [x * 1.25, 1.54, -4.15],
      ],
      open: [
        [x, 0.25 + absX * 0.14, 3.8],
        [x, 0.30 + absX * 0.11, 2.7],
        [x * 1.1, 0.58, 1.35],
        [x * 1.15, 0.87 - absX * 0.22, 0.42],
        [x * 1.05, 0.99 - absX * 0.26, -0.28],
        [x * 0.95, 0.80 - absX * 0.12, -1.30],
        [x * 1.1, 0.86, -2.42],
        [x * 1.12, 0.89, -3.20], // Flattened horizontal airflow when DRS opens!
        [x * 1.15, 0.91, -4.15],
      ],
      speedMul: 1.05 - absX * 0.2,
    });
  }

  // 2. Sidepod downwash streamlines (left & right symmetric pairs)
  for (const sign of [-1, 1] as const) {
    // Upper sidepod downwash ramp -> rear wing outer edge
    specs.push({
      closed: [
        [sign * 0.38, 0.24, 3.7],
        [sign * 0.44, 0.34, 2.4],
        [sign * 0.50, 0.54, 1.1],
        [sign * 0.56, 0.70, 0.25],
        [sign * 0.48, 0.56, -0.55],
        [sign * 0.36, 0.44, -1.35],
        [sign * 0.38, 0.72, -2.20],
        [sign * 0.42, 1.12, -3.20],
        [sign * 0.45, 1.32, -4.10],
      ],
      open: [
        [sign * 0.38, 0.24, 3.7],
        [sign * 0.44, 0.34, 2.4],
        [sign * 0.50, 0.54, 1.1],
        [sign * 0.56, 0.70, 0.25],
        [sign * 0.48, 0.56, -0.55],
        [sign * 0.36, 0.44, -1.35],
        [sign * 0.38, 0.68, -2.20],
        [sign * 0.40, 0.76, -3.20],
        [sign * 0.42, 0.80, -4.10],
      ],
      speedMul: 0.96,
    });

    // Mid sidepod undercut -> Coke-bottle waist -> diffuser exit
    specs.push({
      closed: [
        [sign * 0.54, 0.16, 3.6],
        [sign * 0.62, 0.25, 2.3],
        [sign * 0.70, 0.36, 1.0],
        [sign * 0.75, 0.38, 0.15],
        [sign * 0.64, 0.26, -0.65],
        [sign * 0.44, 0.22, -1.35],
        [sign * 0.32, 0.26, -2.15],
        [sign * 0.36, 0.44, -3.25],
        [sign * 0.40, 0.55, -4.10],
      ],
      open: [
        [sign * 0.54, 0.16, 3.6],
        [sign * 0.62, 0.25, 2.3],
        [sign * 0.70, 0.36, 1.0],
        [sign * 0.75, 0.38, 0.15],
        [sign * 0.64, 0.26, -0.65],
        [sign * 0.44, 0.22, -1.35],
        [sign * 0.32, 0.26, -2.15],
        [sign * 0.34, 0.36, -3.25],
        [sign * 0.36, 0.40, -4.10],
      ],
      speedMul: 0.92,
    });

    // Outer front-wing outwash -> floor edge -> rear wheel wake
    specs.push({
      closed: [
        [sign * 0.78, 0.14, 3.5],
        [sign * 0.92, 0.22, 2.2],
        [sign * 0.88, 0.20, 0.9],
        [sign * 0.82, 0.18, -0.1],
        [sign * 0.72, 0.17, -0.95],
        [sign * 0.58, 0.24, -1.75],
        [sign * 0.56, 0.46, -2.65],
        [sign * 0.60, 0.64, -3.85],
      ],
      open: [
        [sign * 0.78, 0.14, 3.5],
        [sign * 0.92, 0.22, 2.2],
        [sign * 0.88, 0.20, 0.9],
        [sign * 0.82, 0.18, -0.1],
        [sign * 0.72, 0.17, -0.95],
        [sign * 0.58, 0.24, -1.75],
        [sign * 0.56, 0.38, -2.65],
        [sign * 0.60, 0.46, -3.85],
      ],
      speedMul: 0.88,
    });
  }

  return specs.map((s, idx) => ({
    closedCurve: new THREE.CatmullRomCurve3(s.closed.map((p) => new THREE.Vector3(...p))),
    openCurve: new THREE.CatmullRomCurve3(s.open.map((p) => new THREE.Vector3(...p))),
    speedMul: s.speedMul,
    phaseOffset: (idx * 0.137) % 1,
  }));
}

/**
 * Lightweight 1-draw-call CFD Wind Tunnel Streamlines (110 instanced aerodynamic ribbon dashes).
 * Smoothly flattens rear-wing airflow when DRS opens.
 */
export const AeroWindTunnel: React.FC<AeroWindTunnelProps> = ({
  enabled,
  accentColor,
  telemetryRef,
}) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const streamlines = useMemo(() => buildStreamlines(), []);
  const totalInstances = streamlines.length * PARTICLES_PER_LINE;

  // Reusable math objects (zero per-frame GC churn)
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const pClosed = useMemo(() => new THREE.Vector3(), []);
  const pOpen = useMemo(() => new THREE.Vector3(), []);
  const posNow = useMemo(() => new THREE.Vector3(), []);
  const posNext = useMemo(() => new THREE.Vector3(), []);
  const pClosedNext = useMemo(() => new THREE.Vector3(), []);
  const pOpenNext = useMemo(() => new THREE.Vector3(), []);
  const dirVec = useMemo(() => new THREE.Vector3(), []);
  const zAxis = useMemo(() => new THREE.Vector3(0, 0, 1), []);
  const quat = useMemo(() => new THREE.Quaternion(), []);

  const dashGeo = useMemo(() => new THREE.BoxGeometry(0.011, 0.006, 0.42), []);
  const dashMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    []
  );

  useEffect(() => {
    dashMat.color.set(accentColor).lerp(new THREE.Color('#7dd3fc'), 0.45);
  }, [accentColor, dashMat]);

  useEffect(() => {
    return () => {
      dashGeo.dispose();
      dashMat.dispose();
    };
  }, [dashGeo, dashMat]);

  useFrame((state) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    if (!enabled) {
      mesh.visible = false;
      return;
    }

    mesh.visible = true;
    const t = state.clock.elapsedTime;
    const tel = telemetryRef.current;
    const drs = tel.drsOpen;
    const flowRate = 0.28 + (tel.speed / 335) * 0.55;

    let instanceIdx = 0;
    for (let l = 0; l < streamlines.length; l++) {
      const line = streamlines[l];
      for (let k = 0; k < PARTICLES_PER_LINE; k++) {
        const u = (k / PARTICLES_PER_LINE + t * flowRate * line.speedMul + line.phaseOffset) % 1;
        const uNext = Math.min(0.999, u + 0.015);

        line.closedCurve.getPoint(u, pClosed);
        line.openCurve.getPoint(u, pOpen);
        posNow.copy(pClosed).lerp(pOpen, drs);

        line.closedCurve.getPoint(uNext, pClosedNext);
        line.openCurve.getPoint(uNext, pOpenNext);
        posNext.copy(pClosedNext).lerp(pOpenNext, drs);

        dirVec.subVectors(posNext, posNow);
        if (dirVec.lengthSq() > 1e-6) {
          dirVec.normalize();
          quat.setFromUnitVectors(zAxis, dirVec);
        }

        // Taper smoothly at entry & exit of wind tunnel volume
        const edgeFade = Math.sin(u * Math.PI);
        const lenScale = (0.55 + edgeFade * 0.95) * (1 + (tel.speed / 335) * 0.7);
        const thickScale = 0.45 + edgeFade * 0.7;

        dummy.position.copy(posNow);
        dummy.quaternion.copy(quat);
        dummy.scale.set(thickScale, thickScale, lenScale);
        dummy.updateMatrix();
        mesh.setMatrixAt(instanceIdx++, dummy.matrix);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[dashGeo, dashMat, totalInstances]}
      visible={false}
      frustumCulled={false}
    />
  );
};
