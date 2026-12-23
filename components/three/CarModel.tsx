'use client';

import { useGLTF } from '@react-three/drei';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { AssetErrorBoundary } from './AssetErrorBoundary';

// Normalize so the car's largest dimension is this many units (fills the frame).
const TARGET_SIZE = 8;

/**
 * Frees the GPU copies of a cached model; three re-uploads them on the next render.
 * Until then the cached geometry, materials and textures reference the renderer that drew them.
 */
function releaseGpuResources(root: THREE.Object3D) {
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.dispose();
    const materials: THREE.Material[] = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) value.dispose();
      }
      material.dispose();
    }
  });
}

function LoadedCar({ url }: { url: string }) {
  const { scene } = useGLTF(url);
  const cloned = useMemo(() => {
    const s = scene.clone();
    const box = new THREE.Box3().setFromObject(s);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const scale = maxDim > 0 ? TARGET_SIZE / maxDim : 1;
    // Place car on ground (y = -0.5): offset so bottom of scaled model sits on floor
    const groundY = -0.5;
    const positionY = groundY - box.min.y * scale;
    s.traverse((child) => {
      if ('castShadow' in child) (child as { castShadow: boolean }).castShadow = true;
      if ('receiveShadow' in child) (child as { receiveShadow: boolean }).receiveShadow = true;
    });
    return { scene: s, scale, positionY };
  }, [scene]);

  useEffect(() => () => releaseGpuResources(scene), [scene]);

  return (
    <primitive
      object={cloned.scene}
      scale={cloned.scale}
      position={[0, cloned.positionY, 0]}
      rotation={[0, 0, 0]}
    />
  );
}

export function PlaceholderCar() {
  return (
    <mesh castShadow>
      <icosahedronGeometry args={[2, 1]} />
      <meshBasicMaterial color="#333" wireframe />
    </mesh>
  );
}

export function CarModel({ modelUrl }: { modelUrl: string | null }) {
  if (!modelUrl) return <PlaceholderCar />;
  return (
    <AssetErrorBoundary
      key={modelUrl}
      fallback={<PlaceholderCar />}
      onError={() => useGLTF.clear(modelUrl)}
    >
      <LoadedCar url={modelUrl} />
    </AssetErrorBoundary>
  );
}

export function preloadCarModel(url: string) {
  useGLTF.preload(url);
}
