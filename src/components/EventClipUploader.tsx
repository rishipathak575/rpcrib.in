'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { AllowedVideoMimeType } from '@/types/database';

export const ALLOWED_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
] as const;

export const MAX_VIDEO_SIZE_BYTES = 150 * 1024 * 1024; // 150 MB

export interface PresignResponse {
  uploadUrl: string;
  objectKey: string;
  mediaId: string;
  expiresIn: number;
}

export interface UploadedMediaResult {
  mediaId: string;
  objectKey: string;
  filename: string;
  contentType: AllowedVideoMimeType;
  sizeBytes: number;
}

interface EventClipUploaderProps {
  eventDate: string;
  eventLocation: string;
  onUploadComplete?: (result: UploadedMediaResult) => void;
}

type UploadState =
  | { status: 'idle' }
  | { status: 'presigning'; file: File }
  | { status: 'uploading'; file: File; progress: number; loadedBytes: number }
  | { status: 'success'; result: UploadedMediaResult }
  | { status: 'aborted'; file: File }
  | { status: 'error'; file: File | null; message: string };

const ALLOWED_SET: ReadonlySet<string> = new Set(ALLOWED_VIDEO_MIME_TYPES);

function isAllowedMimeType(type: string): type is AllowedVideoMimeType {
  return ALLOWED_SET.has(type);
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function validateVideoFile(file: File): string | null {
  if (!isAllowedMimeType(file.type)) {
    const detected = file.type || 'unknown type';
    return `Unsupported format (${detected}). Please upload an MP4, WebM, or MOV (.quicktime) clip.`;
  }
  if (file.size <= 0) return 'The selected file is empty (0 bytes).';
  if (file.size > MAX_VIDEO_SIZE_BYTES) {
    return `File is too large (${formatMegabytes(file.size)}). Maximum allowed size is 150 MB.`;
  }
  return null;
}

export function EventClipUploader({
  eventDate,
  eventLocation,
  onUploadComplete,
}: EventClipUploaderProps) {
  const inputId = useId();
  const [uploadState, setUploadState] = useState<UploadState>({ status: 'idle' });
  const [isDragActive, setIsDragActive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const presignAbortRef = useRef<AbortController | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const dragDepthRef = useRef(0);

  const cleanupInFlight = useCallback(() => {
    presignAbortRef.current?.abort();
    presignAbortRef.current = null;
    if (xhrRef.current) {
      xhrRef.current.abort();
      xhrRef.current = null;
    }
  }, []);

  useEffect(() => cleanupInFlight, [cleanupInFlight]);

  const resetUploader = useCallback(() => {
    cleanupInFlight();
    if (fileInputRef.current) fileInputRef.current.value = '';
    setUploadState({ status: 'idle' });
  }, [cleanupInFlight]);

  const startUpload = useCallback(
    async (file: File) => {
      const validationError = validateVideoFile(file);
      if (validationError) {
        if (fileInputRef.current) fileInputRef.current.value = '';
        setUploadState({ status: 'error', file: null, message: validationError });
        return;
      }

      if (!isAllowedMimeType(file.type)) return;
      const contentType: AllowedVideoMimeType = file.type;

      cleanupInFlight();
      const abortController = new AbortController();
      presignAbortRef.current = abortController;
      setUploadState({ status: 'presigning', file });

      let presignData: PresignResponse;
      try {
        const res = await fetch('/api/media/presign', {
          method: 'POST',
          signal: abortController.signal,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            contentType,
            fileSizeBytes: file.size,
            eventDate,
            eventLocation,
          }),
        });

        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `Failed to initialize upload (HTTP ${res.status}).`);
        }

        presignData = (await res.json()) as PresignResponse;
        if (!presignData.uploadUrl || !presignData.objectKey) {
          throw new Error('Server returned an invalid presigned upload payload.');
        }
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setUploadState({ status: 'aborted', file });
          return;
        }
        const message = err instanceof Error ? err.message : 'Unable to request upload URL.';
        setUploadState({ status: 'error', file, message });
        return;
      } finally {
        presignAbortRef.current = null;
      }

      const xhr = new XMLHttpRequest();
      xhrRef.current = xhr;
      setUploadState({ status: 'uploading', file, progress: 0, loadedBytes: 0 });

      xhr.upload.onprogress = (event: ProgressEvent<XMLHttpRequestEventTarget>) => {
        if (!event.lengthComputable) return;
        const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
        setUploadState({ status: 'uploading', file, progress: pct, loadedBytes: event.loaded });
      };

      xhr.onload = () => {
        xhrRef.current = null;
        if (xhr.status >= 200 && xhr.status < 300) {
          const result: UploadedMediaResult = {
            mediaId: presignData.mediaId,
            objectKey: presignData.objectKey,
            filename: file.name,
            contentType,
            sizeBytes: file.size,
          };
          setUploadState({ status: 'success', result });
          onUploadComplete?.(result);
        } else {
          setUploadState({
            status: 'error',
            file,
            message: `Storage rejected the upload (HTTP ${xhr.status}). Please retry.`,
          });
        }
      };

      xhr.onerror = () => {
        xhrRef.current = null;
        setUploadState({
          status: 'error',
          file,
          message: 'Network error interrupted the upload. Check your connection and retry.',
        });
      };

      xhr.ontimeout = () => {
        xhrRef.current = null;
        setUploadState({ status: 'error', file, message: 'Upload timed out. Please try again.' });
      };

      xhr.onabort = () => {
        xhrRef.current = null;
        setUploadState({ status: 'aborted', file });
      };

      xhr.open('PUT', presignData.uploadUrl);
      xhr.setRequestHeader('Content-Type', contentType);
      xhr.send(file);
    },
    [cleanupInFlight, eventDate, eventLocation, onUploadComplete]
  );

  const isBusy = uploadState.status === 'presigning' || uploadState.status === 'uploading';

  return (
    <section
      aria-label="Event video clip uploader"
      className="w-full max-w-xl rounded-2xl border border-zinc-800 bg-zinc-900/80 p-6 text-zinc-100 backdrop-blur-md"
    >
      <input
        ref={fileInputRef}
        id={inputId}
        type="file"
        accept={ALLOWED_VIDEO_MIME_TYPES.join(',')}
        disabled={isBusy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void startUpload(file);
        }}
        className="sr-only"
      />

      {(uploadState.status === 'idle' ||
        uploadState.status === 'error' ||
        uploadState.status === 'aborted') && (
        <div
          onDragEnter={(e) => {
            e.preventDefault();
            e.stopPropagation();
            dragDepthRef.current += 1;
            setIsDragActive(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'copy';
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            dragDepthRef.current -= 1;
            if (dragDepthRef.current <= 0) {
              dragDepthRef.current = 0;
              setIsDragActive(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            dragDepthRef.current = 0;
            setIsDragActive(false);
            if (isBusy) return;
            const droppedFile = e.dataTransfer.files?.[0];
            if (droppedFile) void startUpload(droppedFile);
          }}
          className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
            isDragActive
              ? 'border-amber-500 bg-amber-500/10'
              : 'border-zinc-700 bg-zinc-950/60 hover:border-zinc-500'
          }`}
        >
          <p className="text-sm font-semibold text-white">
            Drag and drop your raw event clip here
          </p>
          <p className="mt-1 text-xs text-zinc-400">
            MP4, WebM, or QuickTime (.mov) · Up to 150 MB
          </p>
          <label
            htmlFor={inputId}
            className="mt-5 cursor-pointer rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-zinc-950 hover:bg-amber-400"
          >
            Choose Video File
          </label>
        </div>
      )}

      {isBusy && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-5">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">{uploadState.file.name}</p>
              <p className="text-xs text-zinc-400 tabular-nums">
                {uploadState.status === 'presigning'
                  ? 'Preparing secure upload…'
                  : `${formatMegabytes(uploadState.loadedBytes)} of ${formatMegabytes(
                      uploadState.file.size
                    )}`}
              </p>
            </div>
            <span className="text-sm font-bold text-amber-400 tabular-nums">
              {uploadState.status === 'uploading' ? `${uploadState.progress}%` : '…'}
            </span>
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full bg-amber-500 transition-[width] duration-150"
              style={{ width: `${uploadState.status === 'uploading' ? uploadState.progress : 5}%` }}
            />
          </div>
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={() => {
                presignAbortRef.current?.abort();
                xhrRef.current?.abort();
              }}
              className="rounded-lg border border-zinc-700 px-3.5 py-1.5 text-xs font-semibold text-zinc-300 hover:border-red-500/60 hover:text-red-300"
            >
              Cancel Upload
            </button>
          </div>
        </div>
      )}

      {uploadState.status === 'error' && (
        <div
          role="alert"
          className="mt-4 flex items-center justify-between gap-4 rounded-xl border border-red-500/40 bg-red-950/30 p-3.5 text-xs text-red-200"
        >
          <p>{uploadState.message}</p>
          <div className="flex shrink-0 gap-2">
            {uploadState.file && (
              <button
                type="button"
                onClick={() => void startUpload(uploadState.file!)}
                className="rounded-lg bg-amber-500 px-3 py-1.5 font-bold text-zinc-950 hover:bg-amber-400"
              >
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={resetUploader}
              className="rounded-lg border border-zinc-700 px-3 py-1.5 font-semibold text-zinc-300 hover:bg-zinc-800"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {uploadState.status === 'aborted' && (
        <div
          role="status"
          className="mt-4 flex items-center justify-between gap-4 rounded-xl border border-zinc-700 bg-zinc-950 p-3.5 text-xs text-zinc-300"
        >
          <p>
            Upload cancelled for <span className="font-semibold">{uploadState.file.name}</span>.
          </p>
          <button
            type="button"
            onClick={resetUploader}
            className="rounded-lg border border-zinc-700 px-3 py-1.5 font-semibold text-zinc-200 hover:bg-zinc-800"
          >
            Clear
          </button>
        </div>
      )}

      {uploadState.status === 'success' && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-emerald-400">Upload Complete</p>
              <p className="truncate text-xs text-zinc-300 tabular-nums">
                {uploadState.result.filename} · {formatMegabytes(uploadState.result.sizeBytes)}
              </p>
            </div>
            <button
              type="button"
              onClick={resetUploader}
              className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-800"
            >
              Upload Another
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
