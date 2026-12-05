import crypto from 'node:crypto';
import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  getR2Client,
  getR2Config,
  MissingR2ConfigurationError,
} from '@/lib/r2/client';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const MAX_FILE_SIZE_BYTES = 157_286_400; // 150 MB
export const PRESIGN_EXPIRES_IN_SEC = 600;

export const ALLOWED_CONTENT_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
] as const;

export type AllowedContentType = (typeof ALLOWED_CONTENT_TYPES)[number];

const EXTENSION_BY_MIME: Record<AllowedContentType, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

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

export const presignRequestSchema = z.object({
  contentType: z.enum(ALLOWED_CONTENT_TYPES, {
    error: 'contentType must be video/mp4, video/webm, or video/quicktime',
  }),
  fileSizeBytes: z
    .number()
    .int('fileSizeBytes must be an integer')
    .positive('fileSizeBytes must be greater than 0')
    .max(MAX_FILE_SIZE_BYTES, 'fileSizeBytes cannot exceed 150 MB (157286400 bytes)'),
  eventDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'eventDate must be formatted as YYYY-MM-DD')
    .refine(isValidCalendarDate, 'eventDate is not a valid calendar date'),
  eventLocation: z
    .string()
    .trim()
    .min(2, 'eventLocation must be at least 2 characters')
    .max(160, 'eventLocation cannot exceed 160 characters'),
});

export interface PresignSuccessResponse {
  uploadUrl: string;
  objectKey: string;
  mediaId: string;
  expiresIn: typeof PRESIGN_EXPIRES_IN_SEC;
}

export interface ApiErrorResponse {
  error: string;
  code: string;
}

type SupabaseClientInstance = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export interface PresignDependencies {
  getSupabase: () => Promise<SupabaseClientInstance>;
  getR2: () => { client: S3Client; bucketName: string };
  generateUuid?: () => string;
}

function jsonError(error: string, code: string, status: number): NextResponse<ApiErrorResponse> {
  return NextResponse.json({ error, code }, { status });
}

export function createPresignHandler(deps: PresignDependencies) {
  return async function handlePresign(
    request: NextRequest
  ): Promise<NextResponse<PresignSuccessResponse | ApiErrorResponse>> {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return jsonError('Invalid JSON request body.', 'INVALID_JSON', 400);
    }

    const parsed = presignRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path.join('.') || 'body';
      return jsonError(
        `Invalid ${field}: ${issue?.message ?? 'validation failed'}`,
        'VALIDATION_ERROR',
        400
      );
    }

    const { contentType, fileSizeBytes, eventDate, eventLocation } = parsed.data;

    try {
      const supabase = await deps.getSupabase();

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
        .eq('user_id', user.id)
        .maybeSingle<{ id: string }>();

      if (vendorError) {
        console.error('[POST /api/media/presign] Vendor lookup failed:', vendorError.message);
        return jsonError('Failed to verify vendor profile.', 'DATABASE_ERROR', 500);
      }

      if (!vendor) {
        return jsonError(
          'A registered vendor profile is required to upload media.',
          'FORBIDDEN_NOT_A_VENDOR',
          403
        );
      }

      const { client, bucketName } = deps.getR2();
      const uuid = deps.generateUuid ? deps.generateUuid() : crypto.randomUUID();
      const ext = EXTENSION_BY_MIME[contentType];
      const objectKey = `raw-videos/${vendor.id}/${uuid}.${ext}`;

      const { data: insertedMedia, error: insertError } = await supabase
        .from('vendor_media')
        .insert({
          vendor_id: vendor.id,
          object_key: objectKey,
          content_type: contentType,
          file_size_bytes: fileSizeBytes,
          event_date: eventDate,
          event_location: eventLocation,
          verification_status: 'processing',
        })
        .select('id')
        .single<{ id: string }>();

      if (insertError || !insertedMedia) {
        console.error('[POST /api/media/presign] Insert failed:', insertError?.message);
        return jsonError('Failed to initialize media record.', 'DATABASE_ERROR', 500);
      }

      try {
        const command = new PutObjectCommand({
          Bucket: bucketName,
          Key: objectKey,
          ContentType: contentType,
          ContentLength: fileSizeBytes,
        });

        const uploadUrl = await getSignedUrl(client, command, {
          expiresIn: PRESIGN_EXPIRES_IN_SEC,
        });

        return NextResponse.json(
          {
            uploadUrl,
            objectKey,
            mediaId: insertedMedia.id,
            expiresIn: PRESIGN_EXPIRES_IN_SEC,
          },
          { status: 201 }
        );
      } catch (signErr: unknown) {
        await supabase.from('vendor_media').delete().eq('id', insertedMedia.id);
        const message = signErr instanceof Error ? signErr.message : 'Failed to sign upload URL';
        console.error('[POST /api/media/presign] R2 presign failed:', message);
        return jsonError('Failed to generate upload URL.', 'STORAGE_PRESIGN_ERROR', 500);
      }
    } catch (err: unknown) {
      if (err instanceof MissingR2ConfigurationError) {
        return jsonError(
          'Media uploads are not configured.',
          'MEDIA_STORAGE_UNAVAILABLE',
          503
        );
      }
      const message = err instanceof Error ? err.message : 'Unexpected server error';
      console.error('[POST /api/media/presign] Unhandled error:', message);
      return jsonError('Internal server error.', 'INTERNAL_ERROR', 500);
    }
  };
}

export const POST = createPresignHandler({
  getSupabase: createSupabaseServerClient,
  getR2: () => ({
    client: getR2Client(),
    bucketName: getR2Config().bucketName,
  }),
});
