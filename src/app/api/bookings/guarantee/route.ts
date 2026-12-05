import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const guaranteeClaimSchema = z.object({
  bookingId: z.string().uuid('bookingId must be a valid UUID'),
  replacementVendorId: z.string().uuid('replacementVendorId must be a valid UUID'),
  adminNotes: z
    .string()
    .trim()
    .min(1, 'adminNotes is required')
    .max(1000, 'adminNotes cannot exceed 1000 characters'),
});

export interface GuaranteeSuccessResponse {
  booking: {
    id: string;
    status: 'replaced_half_price';
    guaranteeTriggered: true;
    replacementVendorId: string;
    finalPayableInr: number;
  };
  claimId: string;
}

export interface ApiErrorResponse {
  error: string;
  code: string;
}

interface BookingRecord {
  id: string;
  user_id: string;
  vendor_id: string;
  total_amount_inr: number;
  guarantee_triggered: boolean;
  status: 'pending' | 'confirmed' | 'cancelled' | 'completed' | 'replaced_half_price';
  replacement_vendor_id: string | null;
  final_payable_inr: number | null;
}

function jsonError(error: string, code: string, status: number): NextResponse<ApiErrorResponse> {
  return NextResponse.json({ error, code }, { status });
}

export interface GuaranteeHandlerDeps {
  getSupabaseUserClient: typeof createSupabaseServerClient;
  getSupabaseAdminClient: typeof createSupabaseAdminClient;
}

export function createGuaranteeHandler(deps: GuaranteeHandlerDeps) {
  return async function handleGuaranteeClaim(
    request: NextRequest
  ): Promise<NextResponse<GuaranteeSuccessResponse | ApiErrorResponse>> {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return jsonError('Invalid JSON request body.', 'INVALID_JSON', 400);
    }

    const parsed = guaranteeClaimSchema.safeParse(rawBody);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path.join('.') || 'body';
      return jsonError(
        `Invalid ${field}: ${issue?.message ?? 'validation failed'}`,
        'VALIDATION_ERROR',
        400
      );
    }

    const { bookingId, replacementVendorId, adminNotes } = parsed.data;

    try {
      const supabaseUser = await deps.getSupabaseUserClient();
      const {
        data: { user },
        error: authError,
      } = await supabaseUser.auth.getUser();

      if (authError || !user) {
        return jsonError('Authentication required.', 'UNAUTHORIZED', 401);
      }

      const admin = deps.getSupabaseAdminClient();

      const { data: booking, error: bookingError } = await admin
        .from('bookings')
        .select(
          'id, user_id, vendor_id, total_amount_inr, guarantee_triggered, status, replacement_vendor_id, final_payable_inr'
        )
        .eq('id', bookingId)
        .maybeSingle<BookingRecord>();

      if (bookingError) {
        console.error('[POST /api/bookings/guarantee] Booking lookup failed:', bookingError.message);
        return jsonError('Failed to fetch booking.', 'DATABASE_ERROR', 500);
      }

      if (!booking) {
        return jsonError('Booking not found.', 'BOOKING_NOT_FOUND', 404);
      }

      let isAdmin = user.app_metadata?.role === 'admin';
      if (!isAdmin && booking.user_id !== user.id) {
        const { data: profile } = await admin
          .from('profiles')
          .select('role')
          .eq('id', user.id)
          .maybeSingle<{ role: string | null }>();
        isAdmin = profile?.role === 'admin';
      }

      if (!isAdmin && booking.user_id !== user.id) {
        return jsonError(
          'You are not authorized to trigger a guarantee claim for this booking.',
          'FORBIDDEN',
          403
        );
      }

      if (booking.guarantee_triggered || booking.status === 'replaced_half_price') {
        return jsonError(
          'A 50% replacement guarantee has already been triggered for this booking.',
          'GUARANTEE_ALREADY_TRIGGERED',
          409
        );
      }

      if (replacementVendorId === booking.vendor_id) {
        return jsonError(
          'replacementVendorId must differ from the original booked vendor.',
          'INVALID_REPLACEMENT_VENDOR',
          400
        );
      }

      const { data: replacementVendor, error: vendorError } = await admin
        .from('vendors')
        .select('id')
        .eq('id', replacementVendorId)
        .maybeSingle<{ id: string }>();

      if (vendorError) {
        console.error('[POST /api/bookings/guarantee] Vendor lookup failed:', vendorError.message);
        return jsonError('Failed to verify replacement vendor.', 'DATABASE_ERROR', 500);
      }

      if (!replacementVendor) {
        return jsonError('Replacement vendor not found.', 'REPLACEMENT_VENDOR_NOT_FOUND', 404);
      }

      const { data: existingClaim, error: claimLookupError } = await admin
        .from('cancellation_claims')
        .select('id')
        .eq('booking_id', bookingId)
        .maybeSingle<{ id: string }>();

      if (claimLookupError) {
        console.error('[POST /api/bookings/guarantee] Claim lookup failed:', claimLookupError.message);
        return jsonError('Failed to check existing claims.', 'DATABASE_ERROR', 500);
      }

      if (existingClaim) {
        return jsonError(
          'A cancellation claim already exists for this booking.',
          'DUPLICATE_CLAIM',
          409
        );
      }

      const finalPayableInr = Math.round(booking.total_amount_inr * 0.5);

      const { data: updatedBooking, error: updateError } = await admin
        .from('bookings')
        .update({
          guarantee_triggered: true,
          replacement_vendor_id: replacementVendorId,
          status: 'replaced_half_price',
          final_payable_inr: finalPayableInr,
        })
        .eq('id', bookingId)
        .eq('guarantee_triggered', false)
        .select('id')
        .maybeSingle<{ id: string }>();

      if (updateError) {
        console.error('[POST /api/bookings/guarantee] Update failed:', updateError.message);
        return jsonError('Failed to update booking guarantee state.', 'DATABASE_ERROR', 500);
      }

      if (!updatedBooking) {
        return jsonError(
          'A 50% replacement guarantee has already been triggered for this booking.',
          'GUARANTEE_ALREADY_TRIGGERED',
          409
        );
      }

      const { data: insertedClaim, error: claimInsertError } = await admin
        .from('cancellation_claims')
        .insert({
          booking_id: bookingId,
          original_vendor_id: booking.vendor_id,
          replacement_vendor_id: replacementVendorId,
          triggered_by_user_id: user.id,
          final_payable_inr: finalPayableInr,
          admin_notes: adminNotes,
        })
        .select('id')
        .single<{ id: string }>();

      if (claimInsertError || !insertedClaim) {
        await admin
          .from('bookings')
          .update({
            guarantee_triggered: false,
            replacement_vendor_id: booking.replacement_vendor_id,
            status: booking.status,
            final_payable_inr: booking.final_payable_inr,
          })
          .eq('id', bookingId);

        if (claimInsertError?.code === '23505') {
          return jsonError(
            'A cancellation claim already exists for this booking.',
            'DUPLICATE_CLAIM',
            409
          );
        }

        console.error('[POST /api/bookings/guarantee] Claim insert failed:', claimInsertError?.message);
        return jsonError('Failed to record cancellation claim.', 'DATABASE_ERROR', 500);
      }

      return NextResponse.json(
        {
          booking: {
            id: updatedBooking.id,
            status: 'replaced_half_price',
            guaranteeTriggered: true,
            replacementVendorId,
            finalPayableInr,
          },
          claimId: insertedClaim.id,
        },
        { status: 200 }
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unexpected server error';
      console.error('[POST /api/bookings/guarantee] Unhandled error:', message);
      return jsonError('Internal server error.', 'INTERNAL_ERROR', 500);
    }
  };
}

export const POST = createGuaranteeHandler({
  getSupabaseUserClient: createSupabaseServerClient,
  getSupabaseAdminClient: createSupabaseAdminClient,
});
