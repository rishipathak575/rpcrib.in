'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { StickyBookingWorkflow, type BookableVendor } from '@/components/StickyBookingWorkflow';

export const CITY_ZONES = ['Noida', 'Greater Noida', 'Noida Extension'] as const;
export type CityZone = (typeof CITY_ZONES)[number];

export const CATEGORIES = [
  'Live Music',
  'Workshops',
  'Food & Pop-ups',
  'Comedy',
  'Wellness',
] as const;
export type EventCategory = (typeof CATEGORIES)[number];

export interface MarketplaceFilters {
  city_zone: CityZone | '';
  category: EventCategory | '';
  max_price: number;
}

export interface VerifiedRawMedia {
  id: string;
  playbackUrl: string;
  posterUrl: string | null;
  durationSec: number | null;
  aspectRatio: string;
}

export interface VendorEvent {
  id: string;
  name: string;
  vendorName: string;
  city_zone: CityZone;
  category: EventCategory;
  priceInr: number;
  verified: boolean;
  media: VerifiedRawMedia[];
}

interface VendorsApiResponse {
  vendors: VendorEvent[];
}

const PRICE_MIN = 1000;
const PRICE_MAX = 50000;
const PRICE_STEP = 500;
const DEFAULT_MAX_PRICE = 25000;
const DEBOUNCE_MS = 280;

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

function isCityZone(value: string | null): value is CityZone {
  return value !== null && (CITY_ZONES as readonly string[]).includes(value);
}

function isCategory(value: string | null): value is EventCategory {
  return value !== null && (CATEGORIES as readonly string[]).includes(value);
}

function parsePrice(value: string | null): number {
  if (value === null) return DEFAULT_MAX_PRICE;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_MAX_PRICE;
  return Math.min(Math.max(Math.round(parsed), PRICE_MIN), PRICE_MAX);
}

function parseFiltersFromParams(params: URLSearchParams): MarketplaceFilters {
  const rawZone = params.get('city_zone');
  const rawCategory = params.get('category');
  const rawPrice = params.get('max_price');

  return {
    city_zone: isCityZone(rawZone) ? rawZone : '',
    category: isCategory(rawCategory) ? rawCategory : '',
    max_price: parsePrice(rawPrice),
  };
}

function buildQueryString(filters: MarketplaceFilters): string {
  const params = new URLSearchParams();
  if (filters.city_zone) params.set('city_zone', filters.city_zone);
  if (filters.category) params.set('category', filters.category);
  if (filters.max_price !== DEFAULT_MAX_PRICE) {
    params.set('max_price', String(filters.max_price));
  }
  return params.toString();
}

export function MarketplaceExplorer() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const zoneId = useId();
  const categoryId = useId();
  const priceId = useId();

  const [filters, setFilters] = useState<MarketplaceFilters>(() =>
    parseFiltersFromParams(new URLSearchParams(searchParams.toString()))
  );
  const [vendors, setVendors] = useState<VendorEvent[]>([]);
  const [selectedVendor, setSelectedVendor] = useState<BookableVendor | null>(null);
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const fromUrl = parseFiltersFromParams(new URLSearchParams(searchParams.toString()));
    setFilters((prev) => {
      if (
        prev.city_zone === fromUrl.city_zone &&
        prev.category === fromUrl.category &&
        prev.max_price === fromUrl.max_price
      ) {
        return prev;
      }
      return fromUrl;
    });
  }, [searchParams]);

  const syncUrl = useCallback(
    (next: MarketplaceFilters) => {
      const nextQs = buildQueryString(next);
      const currentQs = searchParams.toString();
      if (nextQs === currentQs) return;
      router.replace(nextQs ? `${pathname}?${nextQs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  const updateFilter = useCallback(
    <K extends keyof MarketplaceFilters>(key: K, value: MarketplaceFilters[K]) => {
      setFilters((prev) => {
        const next: MarketplaceFilters = { ...prev, [key]: value };
        syncUrl(next);
        return next;
      });
    },
    [syncUrl]
  );

  const resetFilters = useCallback(() => {
    const defaults: MarketplaceFilters = {
      city_zone: '',
      category: '',
      max_price: DEFAULT_MAX_PRICE,
    };
    setFilters(defaults);
    syncUrl(defaults);
  }, [syncUrl]);

  useEffect(() => {
    setStatus('loading');
    setErrorMessage(null);

    const timerId = window.setTimeout(async () => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const query = new URLSearchParams();
      if (filters.city_zone) query.set('city_zone', filters.city_zone);
      if (filters.category) query.set('category', filters.category);
      query.set('max_price', String(filters.max_price));

      try {
        const response = await fetch(`/api/vendors?${query.toString()}`, {
          method: 'GET',
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });

        if (!response.ok) {
          throw new Error(`Unable to load experiences (HTTP ${response.status}).`);
        }

        const data = (await response.json()) as VendorsApiResponse;
        const list = Array.isArray(data.vendors) ? data.vendors : [];
        setVendors(list);
        if (list.length > 0 && !selectedVendor) {
          setSelectedVendor({
            id: list[0].id,
            name: list[0].name,
            vendorName: list[0].vendorName,
            priceInr: list[0].priceInr,
            city_zone: list[0].city_zone,
          });
        }
        setStatus('success');
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const message =
          err instanceof Error ? err.message : 'Network error while fetching vendors.';
        setErrorMessage(message);
        setStatus('error');
      }
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timerId);
      abortControllerRef.current?.abort();
    };
  }, [filters, retryToken, selectedVendor]);

  const hasActiveFilters = useMemo(
    () =>
      filters.city_zone !== '' ||
      filters.category !== '' ||
      filters.max_price !== DEFAULT_MAX_PRICE,
    [filters]
  );

  return (
    <>
      <section aria-labelledby="explorer-heading" className="marketplace-showcase">
        <header className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 id="explorer-heading" className="text-2xl font-bold tracking-tight text-white">
              Explore Hyperlocal Experiences
            </h1>
            <p className="text-sm text-zinc-400">
              Verified event vendors across Noida, Greater Noida &amp; Noida Extension.
            </p>
          </div>

          <p aria-live="polite" className="text-sm font-medium text-zinc-400 tabular-nums">
            {status === 'loading'
              ? 'Updating results…'
              : status === 'success'
                ? `${vendors.length} ${vendors.length === 1 ? 'vendor' : 'vendors'} found`
                : 'Could not load results'}
          </p>
        </header>

        <form
          role="search"
          aria-label="Filter local vendors"
          onSubmit={(e) => e.preventDefault()}
          className="mb-8 grid grid-cols-1 gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4 backdrop-blur-md md:grid-cols-4 md:items-end"
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={zoneId} className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              City Zone
            </label>
            <select
              id={zoneId}
              name="city_zone"
              value={filters.city_zone}
              onChange={(e) => {
                const val = e.target.value;
                updateFilter('city_zone', isCityZone(val) ? val : '');
              }}
              className="h-10 rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500"
            >
              <option value="">All Zones</option>
              {CITY_ZONES.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={categoryId} className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Category
            </label>
            <select
              id={categoryId}
              name="category"
              value={filters.category}
              onChange={(e) => {
                const val = e.target.value;
                updateFilter('category', isCategory(val) ? val : '');
              }}
              className="h-10 rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500"
            >
              <option value="">All Categories</option>
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor={priceId} className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Max Price
              </label>
              <output htmlFor={priceId} className="text-sm font-semibold text-amber-400 tabular-nums">
                {inrFormatter.format(filters.max_price)}
              </output>
            </div>
            <input
              id={priceId}
              name="max_price"
              type="range"
              min={PRICE_MIN}
              max={PRICE_MAX}
              step={PRICE_STEP}
              value={filters.max_price}
              onChange={(e) => updateFilter('max_price', Number(e.target.value))}
              className="h-10 w-full cursor-pointer accent-amber-500"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={resetFilters}
              disabled={!hasActiveFilters}
              className="h-10 w-full rounded-lg border border-zinc-700 px-4 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 md:w-auto"
            >
              Reset Filters
            </button>
          </div>
        </form>

        {status === 'loading' && (
          <div role="status" aria-busy="true" className="event-grid">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="flex flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4"
              >
                <div className="mb-4 aspect-[9/16] w-full animate-pulse rounded-xl bg-zinc-800" />
                <div className="mb-2 h-5 w-3/4 animate-pulse rounded bg-zinc-800" />
                <div className="h-4 w-1/2 animate-pulse rounded bg-zinc-800" />
              </div>
            ))}
          </div>
        )}

        {status === 'error' && (
          <div
            role="alert"
            className="flex flex-col items-center justify-center rounded-2xl border border-red-900/60 bg-red-950/20 px-6 py-12 text-center"
          >
            <p className="mb-2 text-lg font-semibold text-red-300">Something went wrong</p>
            <p className="mb-6 max-w-md text-sm text-zinc-400">
              {errorMessage ?? 'Unable to reach the marketplace server.'}
            </p>
            <button
              type="button"
              onClick={() => setRetryToken((t) => t + 1)}
              className="rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-bold text-zinc-950 hover:bg-amber-400"
            >
              Retry Request
            </button>
          </div>
        )}

        {status === 'success' && vendors.length === 0 && (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900/50 px-6 py-14 text-center">
            <p className="mb-2 text-lg font-semibold text-white">No matching vendors</p>
            <p className="mb-6 max-w-md text-sm text-zinc-400">
              Try expanding your city zone or raising the maximum price above{' '}
              <span className="font-semibold text-zinc-200 tabular-nums">
                {inrFormatter.format(filters.max_price)}
              </span>
              .
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-bold text-zinc-950 hover:bg-amber-400"
            >
              Reset All Filters
            </button>
          </div>
        )}

        {status === 'success' && vendors.length > 0 && (
          <div className="event-grid">
            {vendors.map((vendor) => {
              const primaryClip = vendor.media[0];
              return (
                <article key={vendor.id} className="event-card">
                  <div className="event-media">
                    {primaryClip?.posterUrl ? (
                      <img src={primaryClip.posterUrl} alt={vendor.name} loading="lazy" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-xs text-zinc-500">
                        9:16 Preview
                      </div>
                    )}
                    <div className="absolute inset-x-3 top-3 z-10 flex items-center justify-between gap-2">
                      <span className="glass-surface rounded-full px-2.5 py-1 text-xs font-medium text-zinc-100">
                        {vendor.city_zone}
                      </span>
                      {vendor.verified && <span className="verified-badge">Verified</span>}
                    </div>
                  </div>

                  <div className="flex flex-1 flex-col p-4">
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-amber-400">
                      {vendor.category}
                    </p>
                    <h2 className="mb-1 line-clamp-2 text-base font-bold text-white">
                      {vendor.name}
                    </h2>
                    <p className="mb-4 text-sm text-zinc-400">by {vendor.vendorName}</p>

                    <div className="mt-auto flex items-center justify-between border-t border-zinc-800/80 pt-3">
                      <span className="text-lg font-bold text-white tabular-nums">
                        {inrFormatter.format(vendor.priceInr)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedVendor({
                            id: vendor.id,
                            name: vendor.name,
                            vendorName: vendor.vendorName,
                            priceInr: vendor.priceInr,
                            city_zone: vendor.city_zone,
                          })
                        }
                        className="rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-bold text-zinc-950 hover:bg-amber-400"
                      >
                        Select Slot
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {selectedVendor && <StickyBookingWorkflow vendor={selectedVendor} />}
    </>
  );
}
