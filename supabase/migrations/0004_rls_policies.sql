-- ============================================================================
-- 0004: Supabase Row Level Security (RLS) Policies & Admin Helper
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cancellation_claims ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_rpcrib_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT p.role = 'admin'
      FROM public.profiles p
      WHERE p.id = auth.uid()
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.is_rpcrib_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_rpcrib_admin() TO authenticated, anon;

DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
CREATE POLICY profiles_select_own_or_admin
  ON public.profiles FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_rpcrib_admin());

DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
CREATE POLICY profiles_insert_own
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid() AND role = 'customer');

DROP POLICY IF EXISTS profiles_update_own_or_admin ON public.profiles;
CREATE POLICY profiles_update_own_or_admin
  ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_rpcrib_admin())
  WITH CHECK (public.is_rpcrib_admin() OR (id = auth.uid() AND role <> 'admin'));

DROP POLICY IF EXISTS vendors_select_public_verified_or_owner ON public.vendors;
CREATE POLICY vendors_select_public_verified_or_owner
  ON public.vendors FOR SELECT TO anon, authenticated
  USING (is_verified = true OR user_id = auth.uid() OR public.is_rpcrib_admin());

DROP POLICY IF EXISTS vendors_insert_owner ON public.vendors;
CREATE POLICY vendors_insert_owner
  ON public.vendors FOR INSERT TO authenticated
  WITH CHECK ((user_id = auth.uid() AND is_verified = false) OR public.is_rpcrib_admin());

DROP POLICY IF EXISTS vendors_update_owner_or_admin ON public.vendors;
CREATE POLICY vendors_update_owner_or_admin
  ON public.vendors FOR UPDATE TO authenticated
  USING (user_id = auth.uid() OR public.is_rpcrib_admin())
  WITH CHECK (
    public.is_rpcrib_admin()
    OR (
      user_id = auth.uid()
      AND is_verified = (SELECT v.is_verified FROM public.vendors v WHERE v.id = vendors.id)
    )
  );

DROP POLICY IF EXISTS vendor_media_select_verified_or_owner ON public.vendor_media;
CREATE POLICY vendor_media_select_verified_or_owner
  ON public.vendor_media FOR SELECT TO anon, authenticated
  USING (
    (
      verification_status = 'verified_raw'
      AND EXISTS (
        SELECT 1 FROM public.vendors v
        WHERE v.id = vendor_media.vendor_id AND v.is_verified = true
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = vendor_media.vendor_id AND v.user_id = auth.uid()
    )
    OR public.is_rpcrib_admin()
  );

DROP POLICY IF EXISTS vendor_media_insert_owner ON public.vendor_media;
CREATE POLICY vendor_media_insert_owner
  ON public.vendor_media FOR INSERT TO authenticated
  WITH CHECK (
    public.is_rpcrib_admin()
    OR (
      verification_status = 'processing'
      AND EXISTS (
        SELECT 1 FROM public.vendors v
        WHERE v.id = vendor_media.vendor_id AND v.user_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS vendor_media_update_owner_or_admin ON public.vendor_media;
CREATE POLICY vendor_media_update_owner_or_admin
  ON public.vendor_media FOR UPDATE TO authenticated
  USING (
    public.is_rpcrib_admin()
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = vendor_media.vendor_id AND v.user_id = auth.uid()
    )
  )
  WITH CHECK (
    public.is_rpcrib_admin()
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = vendor_media.vendor_id AND v.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS bookings_select_participants_or_admin ON public.bookings;
CREATE POLICY bookings_select_participants_or_admin
  ON public.bookings FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_rpcrib_admin()
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.user_id = auth.uid()
        AND (v.id = bookings.vendor_id OR v.id = bookings.replacement_vendor_id)
    )
  );

DROP POLICY IF EXISTS bookings_insert_customer ON public.bookings;
CREATE POLICY bookings_insert_customer
  ON public.bookings FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() OR public.is_rpcrib_admin());

DROP POLICY IF EXISTS bookings_update_participants_or_admin ON public.bookings;
CREATE POLICY bookings_update_participants_or_admin
  ON public.bookings FOR UPDATE TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_rpcrib_admin()
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.user_id = auth.uid() AND v.id = bookings.vendor_id
    )
  )
  WITH CHECK (
    user_id = auth.uid()
    OR public.is_rpcrib_admin()
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.user_id = auth.uid() AND v.id = bookings.vendor_id
    )
  );

DROP POLICY IF EXISTS claims_select_participants_or_admin ON public.cancellation_claims;
CREATE POLICY claims_select_participants_or_admin
  ON public.cancellation_claims FOR SELECT TO authenticated
  USING (
    public.is_rpcrib_admin()
    OR EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = cancellation_claims.booking_id AND b.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.user_id = auth.uid()
        AND v.id IN (cancellation_claims.original_vendor_id, cancellation_claims.replacement_vendor_id)
    )
  );

DROP POLICY IF EXISTS claims_write_admin_only ON public.cancellation_claims;
CREATE POLICY claims_write_admin_only
  ON public.cancellation_claims FOR ALL TO authenticated
  USING (public.is_rpcrib_admin())
  WITH CHECK (public.is_rpcrib_admin());

