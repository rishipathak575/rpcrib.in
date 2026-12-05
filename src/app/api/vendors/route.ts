import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const CITY_ZONES = ['Noida', 'Greater Noida', 'Noida Extension'] as const;
export type CityZone = (typeof CITY_ZONES)[number];

export const vendorsQuerySchema = z.object({
  category: z.string().trim().min(1).max(64).optional(),
  city_zone: z.enum(CITY_ZONES).optional(),
  max_price: z.coerce
    .number()
    .finite('max_price must be a finite number')
    .positive('max_price must be greater than 0')
    .max(1_000_000, 'max_price exceeds allowed ceiling')
    .optional(),
});

export interface ApiErrorResponse {
  error: string;
  code: string;
}

export interface VerifiedRawMedia {
  id: string;
  playbackUrl: string;
  posterUrl: string | null;
  durationSec: number | null;
  aspectRatio: string;
}

export interface NormalizedVendor {
  id: string;
  name: string;
  vendorName: string;
  category: string;
  city_zone: CityZone;
  priceInr: number;
  verified: boolean;
  media: VerifiedRawMedia[];
}

interface RawMediaRow {
  id: string;
  verification_status: string;
  playback_url: string | null;
  poster_url: string | null;
  duration_sec: number | null;
  aspect_ratio: string | null;
}

interface RawVendorRow {
  id: string;
  title: string;
  business_name: string;
  category: string;
  city_zone: string;
  starting_price_inr: number;
  is_verified: boolean;
  vendor_media: RawMediaRow[] | null;
}

type SupabaseClientInstance = Awaited<ReturnType<typeof createSupabaseServerClient>>;

function jsonError(error: string, code: string, status: number): NextResponse<ApiErrorResponse> {
  return NextResponse.json({ error, code }, { status });
}

function normalizeCityZone(raw: string): CityZone | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'noida') return 'Noida';
  if (normalized === 'greater noida') return 'Greater Noida';
  if (normalized === 'noida extension') return 'Noida Extension';
  return null;
}

export function normalizeVendorRows(rows: readonly RawVendorRow[]): NormalizedVendor[] {
  const result: NormalizedVendor[] = [];

  for (const row of rows) {
    const cityZone = normalizeCityZone(row.city_zone);
    if (!cityZone) continue;

    const media: VerifiedRawMedia[] = (row.vendor_media ?? [])
      .filter(
        (item): item is RawMediaRow & { playback_url: string } =>
          item.verification_status === 'verified_raw' && Boolean(item.playback_url)
      )
      .map((item) => ({
        id: item.id,
        playbackUrl: item.playback_url,
        posterUrl: item.poster_url,
        durationSec: item.duration_sec,
        aspectRatio: item.aspect_ratio ?? '9:16',
      }));

    result.push({
      id: row.id,
      name: row.title,
      vendorName: row.business_name,
      category: row.category,
      city_zone: cityZone,
      priceInr: row.starting_price_inr,
      verified: row.is_verified,
      media,
    });
  }

  return result;
}

export function parseVendorsSearchParams(searchParams: URLSearchParams) {
  return vendorsQuerySchema.safeParse({
    category: searchParams.get('category') || undefined,
    city_zone: searchParams.get('city_zone') || undefined,
    max_price: searchParams.get('max_price') || undefined,
  });
}

export function createGetVendorsHandler(
  getClient: () => Promise<SupabaseClientInstance>
) {
  return async function handleGetVendors(
    request: NextRequest
  ): Promise<NextResponse<{ vendors: NormalizedVendor[] } | ApiErrorResponse>> {
    const parsed = parseVendorsSearchParams(request.nextUrl.searchParams);

    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const field = firstIssue?.path.join('.') || 'query';
      return jsonError(
        `Invalid ${field}: ${firstIssue?.message ?? 'validation failed'}`,
        'INVALID_QUERY_PARAMS',
        400
      );
    }

    const { category, city_zone, max_price } = parsed.data;

    try {
      const supabase = await getClient();

      let query = supabase
        .from('vendors')
        .select(
          `
          id,
          title,
          business_name,
          category,
          city_zone,
          starting_price_inr,
          is_verified,
          vendor_media (
            id,
            verification_status,
            playback_url,
            poster_url,
            duration_sec,
            aspect_ratio
          )
        `
        )
        .eq('is_verified', true)
        .eq('vendor_media.verification_status', 'verified_raw')
        .order('starting_price_inr', { ascending: true });

      if (city_zone) query = query.eq('city_zone', city_zone);
      if (category) query = query.eq('category', category);
      if (max_price !== undefined) query = query.lte('starting_price_inr', max_price);

      const { data, error } = await query.returns<RawVendorRow[]>();

      if (error) {
        console.error('[GET /api/vendors] Supabase query failed:', error.message);
        return jsonError('Failed to fetch vendors.', 'DATABASE_ERROR', 500);
      }

      if (!data || data.length === 0) {
        return NextResponse.json({ vendors: [] }, { status: 200 });
      }

      return NextResponse.json({ vendors: normalizeVendorRows(data) }, { status: 200 });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unexpected server error';
      console.error('[GET /api/vendors] Unhandled error:', message);
      return jsonError('Internal server error.', 'INTERNAL_ERROR', 500);
    }
  };
}

export const GET = createGetVendorsHandler(createSupabaseServerClient);
