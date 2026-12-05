-- ============================================================================
-- Idempotent Seed Data: 4 Verified Example Vendors
-- Zones: Noida, Greater Noida, Noida Extension
-- ============================================================================

INSERT INTO auth.users (
  id,
  instance_id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
VALUES
  (
    '10000000-0000-4000-8000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'aarav.acoustic@example.in',
    '$2a$10$abcdefghijklmnopqrstuv',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Aarav Sharma"}'::jsonb,
    now(),
    now()
  ),
  (
    '10000000-0000-4000-8000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'meera.claystudio@example.in',
    '$2a$10$abcdefghijklmnopqrstuv',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Meera Verma"}'::jsonb,
    now(),
    now()
  ),
  (
    '10000000-0000-4000-8000-000000000003',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'kabir.chaatcraft@example.in',
    '$2a$10$abcdefghijklmnopqrstuv',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Kabir Malhotra"}'::jsonb,
    now(),
    now()
  ),
  (
    '10000000-0000-4000-8000-000000000004',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'rohan.standup@example.in',
    '$2a$10$abcdefghijklmnopqrstuv',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Rohan Kapoor"}'::jsonb,
    now(),
    now()
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, role, full_name, phone_number, phone_verified)
VALUES
  ('10000000-0000-4000-8000-000000000001', 'vendor', 'Aarav Sharma', '+919810000101', true),
  ('10000000-0000-4000-8000-000000000002', 'vendor', 'Meera Verma', '+919810000102', true),
  ('10000000-0000-4000-8000-000000000003', 'vendor', 'Kabir Malhotra', '+919810000103', true),
  ('10000000-0000-4000-8000-000000000004', 'vendor', 'Rohan Kapoor', '+919810000104', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.vendors (
  id, user_id, title, business_name, category, city_zone, starting_price_inr, is_verified
)
VALUES
  (
    '20000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',
    'Rooftop Indie & Sufi Acoustic Duo',
    'Noida Unplugged Collective',
    'Live Music',
    'Noida',
    12500,
    true
  ),
  (
    '20000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000002',
    'Wheel-Throwing Pottery Pop-Up',
    'Mitti & Kiln Studio',
    'Workshops',
    'Greater Noida',
    8500,
    true
  ),
  (
    '20000000-0000-4000-8000-000000000003',
    '10000000-0000-4000-8000-000000000003',
    'Live Artisanal Chaat & Kombucha Bar',
    'Zayka Street Co.',
    'Food & Pop-ups',
    'Noida Extension',
    18000,
    true
  ),
  (
    '20000000-0000-4000-8000-000000000004',
    '10000000-0000-4000-8000-000000000004',
    '45-Min Crowdwork & Stand-Up Set',
    'Sector 18 Laugh Lab',
    'Comedy',
    'Noida',
    9500,
    true
  )
ON CONFLICT (id) DO NOTHING;

