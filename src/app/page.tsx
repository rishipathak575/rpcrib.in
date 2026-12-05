import { Suspense } from 'react';
import { MarketplaceExplorer } from '@/components/MarketplaceExplorer';

export default function HomePage() {
  return (
    <main className="min-h-screen pb-24">
      <Suspense
        fallback={
          <div className="mx-auto max-w-7xl px-4 py-12 text-sm text-zinc-400">
            Loading marketplace…
          </div>
        }
      >
        <MarketplaceExplorer />
      </Suspense>
    </main>
  );
}
