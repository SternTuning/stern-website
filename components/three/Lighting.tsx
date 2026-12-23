'use client';

import { Environment, useEnvironment } from '@react-three/drei';
import { Suspense, useEffect } from 'react';
import { AssetErrorBoundary } from './AssetErrorBoundary';

const ENVIRONMENT_PRESET = 'night';

function NightEnvironment() {
  const texture = useEnvironment({ preset: ENVIRONMENT_PRESET });
  // The texture stays cached between visits; without this it keeps the unmounted renderer alive.
  useEffect(() => () => texture.dispose(), [texture]);
  return <Environment map={texture} environmentIntensity={0.6} background={false} />;
}

export function Lighting({ isMobile = false }: { isMobile?: boolean }) {
  return (
    <>
      <ambientLight intensity={isMobile ? 0.42 : 0.08} />
      {/* Key light — strong from front-side, like a showroom spotlight */}
      <directionalLight
        position={[6, 8, 10]}
        intensity={isMobile ? 2 : 2.5}
        castShadow={!isMobile}
        shadow-mapSize={[1024, 1024]}
        shadow-camera-far={80}
        shadow-camera-left={-25}
        shadow-camera-right={25}
        shadow-camera-top={25}
        shadow-camera-bottom={-25}
        shadow-bias={-0.0002}
      />
      {/* Fill — softer from the other side */}
      <directionalLight position={[-8, 5, 6]} intensity={0.6} />
      {/* Rim / back light — separates car from background */}
      <directionalLight position={[-4, 6, -12]} intensity={1.2} color="#e8e8e8" />
      <directionalLight position={[5, 4, -10]} intensity={0.8} color="#ffffff" />
      {/* Subtle top light for hood/roof definition */}
      {!isMobile && (
        <>
          <pointLight position={[0, 15, 2]} intensity={0.4} distance={40} decay={2} />
          <pointLight position={[-3, 3, 5]} intensity={0.3} distance={25} color="#fff8f0" />
          {/* Reflections come from a third-party CDN: the car must render without them. */}
          <AssetErrorBoundary
            fallback={null}
            onError={() => useEnvironment.clear({ preset: ENVIRONMENT_PRESET })}
          >
            <Suspense fallback={null}>
              <NightEnvironment />
            </Suspense>
          </AssetErrorBoundary>
        </>
      )}
    </>
  );
}
