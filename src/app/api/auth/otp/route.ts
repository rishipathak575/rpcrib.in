import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const INDIAN_E164_REGEX = /^\+91[6-9]\d{9}$/;

const phoneSchema = z
  .string()
  .trim()
  .regex(INDIAN_E164_REGEX, 'phone must match +91 followed by 10 digits starting with 6–9');

export const otpRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('send'),
    phone: phoneSchema,
  }),
  z.object({
    action: z.literal('verify'),
    phone: phoneSchema,
    otp: z
      .string()
      .trim()
      .regex(/^\d{4,6}$/, 'otp must be a 4 to 6 digit numeric code'),
  }),
]);

export interface ApiErrorResponse {
  error: string;
  code: string;
}

interface Msg91Response {
  type?: 'success' | 'error';
  message?: string;
}

class MissingMsg91ConfigurationError extends Error {
  constructor() {
    super('OTP provider configuration is missing.');
    this.name = 'MissingMsg91ConfigurationError';
  }
}

function jsonError(error: string, code: string, status: number): NextResponse<ApiErrorResponse> {
  return NextResponse.json({ error, code }, { status });
}

function getMsg91Config(): { authKey: string; templateId: string } {
  const authKey = process.env.MSG91_AUTH_KEY;
  const templateId = process.env.MSG91_TEMPLATE_ID;
  if (!authKey || !templateId) {
    throw new MissingMsg91ConfigurationError();
  }
  return { authKey, templateId };
}

function toMsg91Mobile(e164Phone: string): string {
  return e164Phone.slice(1);
}

async function sendOtpViaMsg91(
  phone: string,
  fetchImpl: typeof fetch
): Promise<{ ok: true } | { ok: false; status: 400 | 502; error: string; code: string }> {
  const { authKey, templateId } = getMsg91Config();
  let response: Response;
  try {
    response = await fetchImpl('https://control.msg91.com/api/v5/otp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        authkey: authKey,
      },
      body: JSON.stringify({
        template_id: templateId,
        mobile: toMsg91Mobile(phone),
      }),
    });
  } catch {
    console.error('[POST /api/auth/otp] Network failure reaching OTP provider');
    return {
      ok: false,
      status: 502,
      error: 'Unable to reach OTP service. Please try again shortly.',
      code: 'UPSTREAM_UNAVAILABLE',
    };
  }

  const data = (await response.json().catch(() => ({}))) as Msg91Response;
  if (!response.ok || data.type === 'error') {
    console.error('[POST /api/auth/otp] MSG91 send failed with status:', response.status);
    return {
      ok: false,
      status: response.status >= 400 && response.status < 500 ? 400 : 502,
      error: 'Failed to dispatch OTP to the provided mobile number.',
      code: 'OTP_SEND_FAILED',
    };
  }
  return { ok: true };
}

async function verifyOtpViaMsg91(
  phone: string,
  otp: string,
  fetchImpl: typeof fetch
): Promise<{ ok: true } | { ok: false; status: 400 | 502; error: string; code: string }> {
  const { authKey } = getMsg91Config();
  const params = new URLSearchParams({ otp, mobile: toMsg91Mobile(phone) });
  let response: Response;
  try {
    response = await fetchImpl(`https://control.msg91.com/api/v5/otp/verify?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json', authkey: authKey },
    });
  } catch {
    console.error('[POST /api/auth/otp] Network failure verifying OTP');
    return {
      ok: false,
      status: 502,
      error: 'Unable to reach OTP verification service.',
      code: 'UPSTREAM_UNAVAILABLE',
    };
  }

  const data = (await response.json().catch(() => ({}))) as Msg91Response;
  if (!response.ok) {
    console.error('[POST /api/auth/otp] MSG91 verify HTTP status:', response.status);
    return {
      ok: false,
      status: response.status >= 400 && response.status < 500 ? 400 : 502,
      error: 'Invalid or expired OTP.',
      code: 'INVALID_OTP',
    };
  }
  if (data.type === 'error') {
    return { ok: false, status: 400, error: 'Invalid or expired OTP.', code: 'INVALID_OTP' };
  }
  return { ok: true };
}

export interface OtpHandlerDeps {
  getSupabaseUserClient: typeof createSupabaseServerClient;
  getSupabaseAdminClient: typeof createSupabaseAdminClient;
  fetchImpl?: typeof fetch;
}

export function createOtpHandler(deps: OtpHandlerDeps) {
  const fetchImpl = deps.fetchImpl ?? fetch;

  return async function handleOtp(request: NextRequest) {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return jsonError('Invalid JSON request body.', 'INVALID_JSON', 400);
    }

    const parsed = otpRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path.join('.') || 'body';
      return jsonError(
        `Invalid ${field}: ${issue?.message ?? 'validation failed'}`,
        'VALIDATION_ERROR',
        400
      );
    }

    const payload = parsed.data;

    try {
      if (payload.action === 'send') {
        const result = await sendOtpViaMsg91(payload.phone, fetchImpl);
        if (!result.ok) return jsonError(result.error, result.code, result.status);
        return NextResponse.json({ sent: true }, { status: 200 });
      }

      const supabaseUser = await deps.getSupabaseUserClient();
      const {
        data: { user },
        error: authError,
      } = await supabaseUser.auth.getUser();

      if (authError || !user) {
        return jsonError('Authentication required to verify phone.', 'UNAUTHORIZED', 401);
      }

      const verifyResult = await verifyOtpViaMsg91(payload.phone, payload.otp, fetchImpl);
      if (!verifyResult.ok) {
        return jsonError(verifyResult.error, verifyResult.code, verifyResult.status);
      }

      const admin = deps.getSupabaseAdminClient();

      const { data: existingProfile, error: lookupError } = await admin
        .from('profiles')
        .select('id, phone_number')
        .eq('phone_number', payload.phone)
        .maybeSingle<{ id: string; phone_number: string | null }>();

      if (lookupError) {
        console.error('[POST /api/auth/otp] Profile lookup failed:', lookupError.message);
        return jsonError('Failed to verify phone ownership.', 'DATABASE_ERROR', 500);
      }

      if (existingProfile && existingProfile.id !== user.id) {
        return jsonError(
          'This mobile number is already linked to another account.',
          'PHONE_ALREADY_IN_USE',
          409
        );
      }

      const { error: upsertError } = await admin.from('profiles').upsert(
        {
          id: user.id,
          phone_number: payload.phone,
          phone_verified: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );

      if (upsertError) {
        if (upsertError.code === '23505') {
          return jsonError(
            'This mobile number is already linked to another account.',
            'PHONE_ALREADY_IN_USE',
            409
          );
        }
        console.error('[POST /api/auth/otp] Profile upsert failed:', upsertError.message);
        return jsonError('Failed to link verified phone number.', 'DATABASE_ERROR', 500);
      }

      return NextResponse.json({ verified: true, phone: payload.phone }, { status: 200 });
    } catch (err: unknown) {
      if (err instanceof MissingMsg91ConfigurationError) {
        return jsonError('OTP sending is not configured.', 'OTP_SERVICE_UNAVAILABLE', 503);
      }
      const safeMsg = err instanceof Error ? err.name : 'UnknownError';
      console.error('[POST /api/auth/otp] Unhandled exception:', safeMsg);
      return jsonError('Internal server error.', 'INTERNAL_ERROR', 500);
    }
  };
}

export const POST = createOtpHandler({
  getSupabaseUserClient: createSupabaseServerClient,
  getSupabaseAdminClient: createSupabaseAdminClient,
});
