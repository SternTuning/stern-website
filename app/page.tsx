import type { Metadata } from 'next';
import { HeroSection } from '@/components/HeroSection';
import { FeatureCards } from '@/components/ui/FeatureCards';

export const metadata: Metadata = {
  alternates: { canonical: '/' },
};

export default function HomePage() {
  return (
    <>
      <link rel="preload" href="/models/c43-optimized.glb" as="fetch" crossOrigin="anonymous" />
      <main>
        <HeroSection />
        <FeatureCards />
      </main>
    </>
  );
}
