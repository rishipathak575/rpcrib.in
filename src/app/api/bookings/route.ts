import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const CITY_ZONES = ['Noida', 'Greater Noida', 'Noida Extension'] as const;
export type CityZone = (typeof CITY_ZONES)[number];

const ACTIVE_BOOKING_STATUSES = ['confirmed', 'replaced_half_price'] as const;

function isValidCalendarDate(isoDate: string): boolean {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export const createBookingSchema = z
  .object({
    vendorId: z.string().uuid('vendorId must be a valid UUID'),
    eventDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'eventDate must be formatted as YYYY-MM-DD')
      .refine(isValidCalendarDate, 'eventDate is not a valid calendar date'),
    cityZone: z.enum(CITY_ZONES),
    venueAddress: z
      .string()
      .trim()
      .min(5, 'venueAddress must be at least 5 characters')
      .max(300, 'venueAddress cannot exceed 300 characters'),
    totalAmountInr: z
      .number()
      .finite('totalAmountInr must be a finite number')
      .positive('totalAmountInr must be greater than 0')
      .max(10_000_000, 'totalAmountInr exceeds maximum allowed limit'),
    advancePaidInr: z
      .number()
      .finite('advancePaidInr must be a finite number')
      .nonnegative('advancePaidInr cannot be negative'),
  })
  .superRefine((data, ctx) => {
    if (data.advancePaidInr > data.totalAmountInr) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['advancePaidInr'],
        message: 'advancePaidInr cannot exceed totalAmountInr',
      });
    }
  });

export interface BookingResponse {
  booking: {
    id: string;
    vendorId: string;
    userId: string;
    eventDate: string;
    cityZone: CityZone;
    venueAddress: string;
    totalAmountInr: number;
    advancePaidInr: number;
    guaranteePayoutInr: number;
    status: string;
    createdAt: string;
  };
}

export interface ApiErrorResponse {
  error: string;
  code: string;
}

interface InsertedBookingRow {
  id: string;
  vendor_id: string;
  user_id: string;
  event_date: string;
  city_zone: CityZone;
  venue_address: string;
  total_amount_inr: number;
  advance_paid_inr: number;
  guarantee_payout_inr: number;
  status: string;
  created_at: string;
}

type SupabaseClientInstance = Awaited<ReturnType<typeof createSupabaseServerClient>>;

function jsonError(error: string, code: string, status: number): NextResponse<ApiErrorResponse> {
  return NextResponse.json({ error, code }, { status });
}

function isBookingConflictPgError(pgCode: string | undefined): boolean {
  return pgCode === '23505' || pgCode === '23P01';
}

export function createPostBookingHandler(
  getSupabase: () => Promise<SupabaseClientInstance>
) {
  return async function handlePostBooking(
    request: NextRequest
  ): Promise<NextResponse<BookingResponse | ApiErrorResponse>> {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return jsonError('Invalid JSON request body.', 'INVALID_JSON', 400);
    }

    const parsed = createBookingSchema.safeParse(rawBody);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path.join('.') || 'body';
      return jsonError(
        `Invalid ${field}: ${issue?.message ?? 'validation failed'}`,
        'VALIDATION_ERROR',
        400
      );
    }

    const { vendorId, eventDate, cityZone, venueAddress, totalAmountInr, advancePaidInr } =
      parsed.data;

    try {
      const supabase = await getSupabase();

      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !user) {
        return jsonError('Authentication required.', 'UNAUTHORIZED', 401);
      }

      const { data: vendor, error: vendorError } = await supabase
        .from('vendors')
        .select('id')
        .eq('id', vendorId)
        .maybeSingle<{ id: string }>();

      if (vendorError) {
        console.error('[POST /api/bookings] Vendor lookup failed:', vendorError.message);
        return jsonError('Failed to verify vendor.', 'DATABASE_ERROR', 500);
      }

      if (!vendor) {
        return jsonError('Vendor not found.', 'VENDOR_NOT_FOUND', 404);
      }

      const { data: existingBooking, error: conflictCheckError } = await supabase
        .from('bookings')
        .select('id')
        .eq('vendor_id', vendorId)
        .eq('event_date', eventDate)
        .in('status', [...ACTIVE_BOOKING_STATUSES])
        .limit(1)
        .maybeSingle<{ id: string }>();

      if (conflictCheckError) {
        console.error('[POST /api/bookings] Conflict check failed:', conflictCheckError.message);
        return jsonError('Failed to check vendor availability.', 'DATABASE_ERROR', 500);
      }

      if (existingBooking) {
        return jsonError(
          `Vendor is already booked on ${eventDate}. Please choose another date.`,
          'BOOKING_DATE_CONFLICT',
          409
        );
      }

      const guaranteePayoutInr = Math.round(totalAmountInr * 0.5);

      const { data: inserted, error: insertError } = await supabase
        .from('bookings')
        .insert({
          vendor_id: vendorId,
          user_id: user.id,
          event_date: eventDate,
          city_zone: cityZone,
          venue_address: venueAddress,
          total_amount_inr: Math.round(totalAmountInr),
          advance_paid_inr: Math.round(advancePaidInr),
          guarantee_payout_inr: guaranteePayoutInr,
          status: 'confirmed',
        })
        .select(
          `
          id,
          vendor_id,
          user_id,
          event_date,
          city_zone,
          venue_address,
          total_amount_inr,
          advance_paid_inr,
          guarantee_payout_inr,
          status,
          created_at
        `
        )
        .single<InsertedBookingRow>();

      if (insertError) {
        if (isBookingConflictPgError(insertError.code)) {
          return jsonError(
            `Vendor is already booked on ${eventDate}. Please choose another date.`,
            'BOOKING_DATE_CONFLICT',
            409
          );
        }
        console.error('[POST /api/bookings] Booking insert failed:', insertError.message);
        return jsonError('Failed to create booking.', 'DATABASE_ERROR', 500);
      }

      if (!inserted) {
        return jsonError('Booking creation returned no record.', 'DATABASE_ERROR', 500);
      }

      return NextResponse.json(
        {
          booking: {
            id: inserted.id,
            vendorId: inserted.vendor_id,
            userId: inserted.user_id,
            eventDate: inserted.event_date,
            cityZone: inserted.city_zone,
            venueAddress: inserted.venue_address,
            totalAmountInr: inserted.total_amount_inr,
            advancePaidInr: inserted.advance_paid_inr,
            guaranteePayoutInr: inserted.guarantee_payout_inr,
            status: inserted.status,
            createdAt: inserted.created_at,
          },
        },
        { status: 201 }
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unexpected server error';
      console.error('[POST /api/bookings] Unhandled error:', message);
      return jsonError('Internal server error.', 'INTERNAL_ERROR', 500);
    }
  };
}

export const POST = createPostBookingHandler(createSupabaseServerClient);
