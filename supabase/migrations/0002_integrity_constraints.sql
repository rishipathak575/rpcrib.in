-- ============================================================================
-- 0002: Database Integrity Constraints (Phone E.164 & Double-Booking Guard)
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_profiles_phone_e164_in'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT chk_profiles_phone_e164_in
      CHECK (phone_number IS NULL OR phone_number ~ '^\+91[6-9][0-9]{9}$');
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_phone_number
  ON public.profiles (phone_number)
  WHERE phone_number IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_bookings_active_vendor_date
  ON public.bookings (vendor_id, event_date)
  WHERE status IN ('confirmed', 'replaced_half_price');

CREATE UNIQUE INDEX IF NOT EXISTS uq_bookings_active_replacement_date
  ON public.bookings (replacement_vendor_id, event_date)
  WHERE replacement_vendor_id IS NOT NULL
    AND status = 'replaced_half_price';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_bookings_distinct_replacement_vendor'
      AND conrelid = 'public.bookings'::regclass
  ) THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT chk_bookings_distinct_replacement_vendor
      CHECK (
        replacement_vendor_id IS NULL
        OR replacement_vendor_id IS DISTINCT FROM vendor_id
      );
  END IF;
END
$$;

