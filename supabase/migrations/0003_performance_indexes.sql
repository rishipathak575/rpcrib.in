-- ============================================================================
-- 0003: Composite & Partial B-Tree Performance Indexes
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_vendors_verified_zone_cat_price
  ON public.vendors (city_zone, category, starting_price_inr)
  WHERE is_verified = true;

CREATE INDEX IF NOT EXISTS idx_vendors_verified_zone_price
  ON public.vendors (city_zone, starting_price_inr)
  WHERE is_verified = true;

CREATE INDEX IF NOT EXISTS idx_vendor_media_verified_raw_recent
  ON public.vendor_media (vendor_id, created_at DESC)
  WHERE verification_status = 'verified_raw';

CREATE INDEX IF NOT EXISTS idx_bookings_user_recent
  ON public.bookings (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_cancellation_claims_recent
  ON public.cancellation_claims (created_at DESC)
  INCLUDE (booking_id, original_vendor_id, replacement_vendor_id, final_payable_inr);

CREATE INDEX IF NOT EXISTS idx_cancellation_claims_original_vendor
  ON public.cancellation_claims (original_vendor_id, created_at DESC);

