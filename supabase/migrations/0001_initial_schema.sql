-- ============================================================================
-- 0001: Hyperlocal Event Vendor Marketplace Core Schema (Idempotent)
-- Zones: Noida, Greater Noida, Noida Extension
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_role') THEN
    CREATE TYPE user_role AS ENUM ('customer', 'vendor', 'admin');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'vendor_category') THEN
    CREATE TYPE vendor_category AS ENUM (
      'Live Music',
      'Workshops',
      'Food & Pop-ups',
      'Comedy',
      'Wellness'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'booking_status') THEN
    CREATE TYPE booking_status AS ENUM (
      'pending',
      'confirmed',
      'cancelled',
      'completed',
      'replaced_half_price'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'media_status') THEN
    CREATE TYPE media_status AS ENUM (
      'processing',
      'verified_raw',
      'rejected'
    );
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role user_role NOT NULL DEFAULT 'customer',
  full_name TEXT,
  phone_number TEXT,
  phone_verified BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.vendors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  business_name TEXT NOT NULL,
  category vendor_category NOT NULL,
  city_zone TEXT NOT NULL,
  starting_price_inr INTEGER NOT NULL,
  is_verified BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_vendors_city_zone
    CHECK (city_zone IN ('Noida', 'Greater Noida', 'Noida Extension')),
  CONSTRAINT chk_vendors_price_positive
    CHECK (starting_price_inr > 0)
);

CREATE TABLE IF NOT EXISTS public.vendor_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL UNIQUE,
  playback_url TEXT,
  poster_url TEXT,
  content_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL,
  duration_sec INTEGER,
  aspect_ratio TEXT NOT NULL DEFAULT '9:16',
  event_date DATE NOT NULL,
  event_location TEXT NOT NULL,
  verification_status media_status NOT NULL DEFAULT 'processing',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_vendor_media_content_type
    CHECK (content_type IN ('video/mp4', 'video/webm', 'video/quicktime')),
  CONSTRAINT chk_vendor_media_file_size
    CHECK (file_size_bytes > 0 AND file_size_bytes <= 157286400),
  CONSTRAINT chk_vendor_media_duration
    CHECK (duration_sec IS NULL OR duration_sec > 0)
);

CREATE TABLE IF NOT EXISTS public.bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID NOT NULL REFERENCES public.vendors(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  event_date DATE NOT NULL,
  city_zone TEXT NOT NULL,
  venue_address TEXT NOT NULL,
  total_amount_inr INTEGER NOT NULL,
  advance_paid_inr INTEGER NOT NULL DEFAULT 0,
  guarantee_payout_inr INTEGER NOT NULL,
  guarantee_triggered BOOLEAN NOT NULL DEFAULT false,
  replacement_vendor_id UUID REFERENCES public.vendors(id) ON DELETE SET NULL,
  final_payable_inr INTEGER,
  status booking_status NOT NULL DEFAULT 'confirmed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_bookings_city_zone
    CHECK (city_zone IN ('Noida', 'Greater Noida', 'Noida Extension')),
  CONSTRAINT chk_bookings_total_inr
    CHECK (total_amount_inr > 0),
  CONSTRAINT chk_bookings_advance_inr
    CHECK (advance_paid_inr >= 0 AND advance_paid_inr <= total_amount_inr),
  CONSTRAINT chk_bookings_guarantee_payout_inr
    CHECK (guarantee_payout_inr >= 0),
  CONSTRAINT chk_bookings_final_payable_inr
    CHECK (final_payable_inr IS NULL OR final_payable_inr >= 0)
);

CREATE TABLE IF NOT EXISTS public.cancellation_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL UNIQUE REFERENCES public.bookings(id) ON DELETE RESTRICT,
  original_vendor_id UUID NOT NULL REFERENCES public.vendors(id) ON DELETE RESTRICT,
  replacement_vendor_id UUID NOT NULL REFERENCES public.vendors(id) ON DELETE RESTRICT,
  triggered_by_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  final_payable_inr INTEGER NOT NULL,
  admin_notes TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_claims_final_payable_inr
    CHECK (final_payable_inr >= 0),
  CONSTRAINT chk_claims_vendors_differ
    CHECK (original_vendor_id <> replacement_vendor_id)
);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_vendors_updated_at ON public.vendors;
CREATE TRIGGER trg_vendors_updated_at
  BEFORE UPDATE ON public.vendors
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_vendor_media_updated_at ON public.vendor_media;
CREATE TRIGGER trg_vendor_media_updated_at
  BEFORE UPDATE ON public.vendor_media
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_bookings_updated_at ON public.bookings;
CREATE TRIGGER trg_bookings_updated_at
  BEFORE UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_cancellation_claims_updated_at ON public.cancellation_claims;
CREATE TRIGGER trg_cancellation_claims_updated_at
  BEFORE UPDATE ON public.cancellation_claims
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

