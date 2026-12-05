'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { CityZone } from '@/types/database';

export interface BookableVendor {
  id: string;
  name: string;
  vendorName: string;
  priceInr: number;
  city_zone: CityZone;
}

export interface BookingSuccessResponse {
  booking: {
    id: string;
    vendorId: string;
    eventDate: string;
    status: string;
  };
}

interface StickyBookingWorkflowProps {
  vendor: BookableVendor;
  onBookingConfirmed?: (booking: BookingSuccessResponse) => void;
}

type WorkflowStep = 'details' | 'otp' | 'confirmed';

type BannerError =
  | { kind: 'conflict'; message: string }
  | { kind: 'server'; message: string }
  | null;

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;
const OTP_REGEX = /^\d{4,6}$/;
const RESEND_COOLDOWN_SEC = 30;

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

function getTodayIsoDate(): string {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

export function StickyBookingWorkflow({
  vendor,
  onBookingConfirmed,
}: StickyBookingWorkflowProps) {
  const dateInputId = useId();
  const addressInputId = useId();
  const phoneInputId = useId();
  const otpInputId = useId();
  const modalTitleId = useId();

  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState<WorkflowStep>('details');

  const [eventDate, setEventDate] = useState<string>(getTodayIsoDate);
  const [venueAddress, setVenueAddress] = useState('');
  const [mobileDigits, setMobileDigits] = useState('');
  const [otpCode, setOtpCode] = useState('');

  const [verifiedPhone, setVerifiedPhone] = useState<`+91${string}` | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  const [fieldErrors, setFieldErrors] = useState<{
    date?: string;
    venueAddress?: string;
    phone?: string;
    otp?: string;
  }>({});
  const [bannerError, setBannerError] = useState<BannerError>(null);
  const [confirmedBooking, setConfirmedBooking] = useState<BookingSuccessResponse | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const dateInputRef = useRef<HTMLInputElement | null>(null);

  const formattedPhone: `+91${string}` | null = INDIAN_MOBILE_REGEX.test(mobileDigits)
    ? `+91${mobileDigits}`
    : null;

  const isPhoneAlreadyVerified = formattedPhone !== null && verifiedPhone === formattedPhone;

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const id = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resendCooldown]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) setIsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSubmitting]);

  useEffect(() => () => abortRef.current?.abort(), []);

  function startNewController(): AbortSignal {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    return controller.signal;
  }

  function validateDetails(): boolean {
    const errors: { date?: string; venueAddress?: string; phone?: string } = {};
    const today = getTodayIsoDate();

    if (!eventDate) errors.date = 'Please select an event date.';
    else if (eventDate < today) errors.date = 'Event date cannot be in the past.';

    if (venueAddress.trim().length < 5) {
      errors.venueAddress = 'Enter a venue address (at least 5 characters).';
    }

    if (!INDIAN_MOBILE_REGEX.test(mobileDigits)) {
      errors.phone = 'Enter a valid 10-digit Indian mobile number starting with 6–9.';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function submitBooking(signal: AbortSignal): Promise<void> {
    const advancePaidInr = Math.round(vendor.priceInr * 0.2);

    const res = await fetch('/api/bookings', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        vendorId: vendor.id,
        eventDate,
        cityZone: vendor.city_zone,
        venueAddress: venueAddress.trim(),
        totalAmountInr: vendor.priceInr,
        advancePaidInr,
      }),
    });

    if (res.status === 409) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setStep('details');
      setBannerError({
        kind: 'conflict',
        message:
          body.error ??
          `${vendor.vendorName} is already booked on ${eventDate}. Please choose another date.`,
      });
      return;
    }

    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setBannerError({
        kind: 'server',
        message: body.error ?? `Booking failed (HTTP ${res.status}). Please try again.`,
      });
      return;
    }

    const data = (await res.json()) as BookingSuccessResponse;
    setConfirmedBooking(data);
    setStep('confirmed');
    onBookingConfirmed?.(data);
  }

  async function handleDetailsSubmit(e: React.FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    if (isSubmitting) return;

    setBannerError(null);
    if (!validateDetails() || !formattedPhone) return;

    setIsSubmitting(true);
    const signal = startNewController();

    try {
      if (isPhoneAlreadyVerified) {
        await submitBooking(signal);
        return;
      }

      const res = await fetch('/api/auth/otp', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ action: 'send', phone: formattedPhone }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setBannerError({
          kind: 'server',
          message: body.error ?? `Unable to send OTP (HTTP ${res.status}).`,
        });
        return;
      }

      setOtpCode('');
      setFieldErrors({});
      setResendCooldown(RESEND_COOLDOWN_SEC);
      setStep('otp');
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setBannerError({
        kind: 'server',
        message: 'Network error while sending OTP. Check your connection and retry.',
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleOtpSubmit(e: React.FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    if (isSubmitting || !formattedPhone) return;

    setBannerError(null);
    if (!OTP_REGEX.test(otpCode)) {
      setFieldErrors({ otp: 'Enter the 4–6 digit verification code sent to your phone.' });
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);
    const signal = startNewController();

    try {
      const verifyRes = await fetch('/api/auth/otp', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ action: 'verify', phone: formattedPhone, otp: otpCode }),
      });

      if (!verifyRes.ok) {
        const body = (await verifyRes.json().catch(() => ({}))) as { error?: string };
        setFieldErrors({ otp: body.error ?? 'Invalid or expired OTP. Please try again.' });
        return;
      }

      setVerifiedPhone(formattedPhone);
      await submitBooking(signal);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setBannerError({
        kind: 'server',
        message: 'Network error during verification. Please retry.',
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleResendOtp(): Promise<void> {
    if (isSubmitting || resendCooldown > 0 || !formattedPhone) return;

    setBannerError(null);
    setIsSubmitting(true);
    const signal = startNewController();

    try {
      const res = await fetch('/api/auth/otp', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ action: 'send', phone: formattedPhone }),
      });
      if (!res.ok) {
        setBannerError({ kind: 'server', message: `Could not resend OTP (HTTP ${res.status}).` });
        return;
      }
      setResendCooldown(RESEND_COOLDOWN_SEC);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setBannerError({ kind: 'server', message: 'Network error while resending OTP.' });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <aside
        aria-label="Booking summary"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-800 bg-zinc-950/90 px-4 py-3 backdrop-blur-md"
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">{vendor.name}</p>
            <p className="text-xs text-zinc-400">
              {vendor.city_zone} ·{' '}
              <span className="font-bold text-zinc-100 tabular-nums">
                {inrFormatter.format(vendor.priceInr)}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setBannerError(null);
              setIsOpen(true);
            }}
            className="shrink-0 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-zinc-950 hover:bg-amber-400"
          >
            Reserve Slot
          </button>
        </div>
      </aside>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmitting) setIsOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={modalTitleId}
            className="w-full max-w-md rounded-t-2xl border border-zinc-800 bg-zinc-900 p-6 text-zinc-100 shadow-2xl sm:rounded-2xl"
          >
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <h2 id={modalTitleId} className="text-lg font-bold text-white">
                  {step === 'confirmed' ? 'Booking Confirmed' : `Reserve ${vendor.vendorName}`}
                </h2>
                <p className="text-xs text-zinc-400 tabular-nums">
                  {vendor.name} · {inrFormatter.format(vendor.priceInr)}
                </p>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setIsOpen(false)}
                aria-label="Close booking dialog"
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white disabled:opacity-40"
              >
                ✕
              </button>
            </div>

            {bannerError?.kind === 'conflict' && (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-sm text-amber-200"
              >
                <p className="font-semibold text-amber-400">Date Unavailable (409 Conflict)</p>
                <p className="mt-1 text-xs leading-relaxed">{bannerError.message}</p>
                <button
                  type="button"
                  onClick={() => {
                    setBannerError(null);
                    dateInputRef.current?.focus();
                  }}
                  className="mt-2.5 text-xs font-bold text-amber-400 underline underline-offset-2"
                >
                  Choose another date
                </button>
              </div>
            )}

            {bannerError?.kind === 'server' && (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-red-500/40 bg-red-950/40 p-3.5 text-sm text-red-200"
              >
                <p className="font-semibold text-red-400">Request Failed</p>
                <p className="mt-1 text-xs">{bannerError.message}</p>
              </div>
            )}

            {step === 'details' && (
              <form onSubmit={handleDetailsSubmit} noValidate className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={dateInputId} className="text-xs font-semibold text-zinc-300">
                    Event Date
                  </label>
                  <input
                    ref={dateInputRef}
                    id={dateInputId}
                    type="date"
                    min={getTodayIsoDate()}
                    value={eventDate}
                    onChange={(e) => {
                      setEventDate(e.target.value);
                      setFieldErrors((prev) => ({ ...prev, date: undefined }));
                      if (bannerError?.kind === 'conflict') setBannerError(null);
                    }}
                    className="h-11 rounded-xl border border-zinc-700 bg-zinc-950 px-3 text-sm text-white tabular-nums"
                  />
                  {fieldErrors.date && <p className="text-xs text-red-400">{fieldErrors.date}</p>}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={addressInputId} className="text-xs font-semibold text-zinc-300">
                    Venue Address ({vendor.city_zone})
                  </label>
                  <input
                    id={addressInputId}
                    type="text"
                    placeholder="e.g., Sector 104 Rooftop Lounge, Noida"
                    value={venueAddress}
                    onChange={(e) => {
                      setVenueAddress(e.target.value);
                      setFieldErrors((prev) => ({ ...prev, venueAddress: undefined }));
                    }}
                    className="h-11 rounded-xl border border-zinc-700 bg-zinc-950 px-3 text-sm text-white"
                  />
                  {fieldErrors.venueAddress && (
                    <p className="text-xs text-red-400">{fieldErrors.venueAddress}</p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={phoneInputId} className="text-xs font-semibold text-zinc-300">
                    Indian Mobile Number
                  </label>
                  <div className="flex h-11 items-center overflow-hidden rounded-xl border border-zinc-700 bg-zinc-950">
                    <span className="border-r border-zinc-800 px-3 text-sm font-semibold text-zinc-400 tabular-nums">
                      +91
                    </span>
                    <input
                      id={phoneInputId}
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      placeholder="9876543210"
                      value={mobileDigits}
                      onChange={(e) => {
                        setMobileDigits(e.target.value.replace(/\D/g, '').slice(0, 10));
                        setFieldErrors((prev) => ({ ...prev, phone: undefined }));
                      }}
                      className="h-full w-full bg-transparent px-3 text-sm text-white tabular-nums outline-none"
                    />
                  </div>
                  {fieldErrors.phone && <p className="text-xs text-red-400">{fieldErrors.phone}</p>}
                  {isPhoneAlreadyVerified && (
                    <p className="text-xs font-medium text-emerald-400">
                      Number verified for this session
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="mt-2 h-11 w-full rounded-xl bg-amber-500 text-sm font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {isSubmitting
                    ? 'Processing…'
                    : isPhoneAlreadyVerified
                      ? 'Confirm Booking'
                      : 'Send OTP'}
                </button>
              </form>
            )}

            {step === 'otp' && (
              <form onSubmit={handleOtpSubmit} noValidate className="flex flex-col gap-4">
                <p className="text-xs text-zinc-400">
                  Enter the code sent to{' '}
                  <span className="font-semibold text-zinc-200 tabular-nums">{formattedPhone}</span>.
                </p>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={otpInputId} className="text-xs font-semibold text-zinc-300">
                    Verification Code
                  </label>
                  <input
                    id={otpInputId}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="••••••"
                    value={otpCode}
                    onChange={(e) => {
                      setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                      setFieldErrors((prev) => ({ ...prev, otp: undefined }));
                    }}
                    className="h-11 rounded-xl border border-zinc-700 bg-zinc-950 px-3 text-center text-lg font-bold tracking-[0.4em] text-white tabular-nums"
                  />
                  {fieldErrors.otp && <p className="text-xs text-red-400">{fieldErrors.otp}</p>}
                </div>

                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      setStep('details');
                      setFieldErrors({});
                      setBannerError(null);
                    }}
                    className="text-zinc-400 hover:text-white"
                  >
                    Change number
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting || resendCooldown > 0}
                    onClick={() => void handleResendOtp()}
                    className="font-semibold text-amber-400 disabled:text-zinc-600 tabular-nums"
                  >
                    {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="mt-2 h-11 w-full rounded-xl bg-amber-500 text-sm font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {isSubmitting ? 'Verifying & Booking…' : 'Verify & Confirm Booking'}
                </button>
              </form>
            )}

            {step === 'confirmed' && confirmedBooking && (
              <div className="flex flex-col gap-4">
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm">
                  <p className="font-semibold text-emerald-400">Reservation Locked</p>
                  <dl className="mt-2 grid grid-cols-2 gap-y-1.5 text-xs text-zinc-300">
                    <dt className="text-zinc-400">Booking ID</dt>
                    <dd className="text-right font-mono text-white">{confirmedBooking.booking.id}</dd>
                    <dt className="text-zinc-400">Event Date</dt>
                    <dd className="text-right tabular-nums text-white">
                      {confirmedBooking.booking.eventDate}
                    </dd>
                  </dl>
                </div>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="h-11 w-full rounded-xl bg-zinc-800 text-sm font-semibold text-white hover:bg-zinc-700"
                >
                  Done
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
