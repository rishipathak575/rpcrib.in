# Hyperlocal Event Vendor Marketplace (Noida / Greater Noida / Noida Extension)

## Local Setup

1. Copy `.env.example` to `.env.local` and set the required Supabase values. Keep `SUPABASE_SERVICE_ROLE_KEY` server-only; never rename it with a `NEXT_PUBLIC_` prefix.
2. In the Supabase SQL Editor, run each migration file in `supabase/migrations/` separately and in order (`0001` through `0004`). Optionally run `supabase/seed.sql` for example vendor records; it does not add fake media URLs. The SQL files do not start their own transactions, so they work in editors that wrap queries in a transaction.
3. Install dependencies and verify:
   ```bash
   npm install
   npm run typecheck
   npm run build
   ```

Cloudflare R2 and MSG91 are optional. Leave their variables unset to deploy without media uploads or OTP sending; the app reports those features as unavailable until configured. The R2 endpoint is derived from `R2_ACCOUNT_ID`, so no separate Cloudflare URL variable is needed.

## Deploy to Vercel

1. Push this directory to a GitHub repository.
2. Import the repository in Vercel.
3. Add the three required Supabase variables from `.env.example` in **Project Settings -> Environment Variables** for the environments you will deploy to. Do not add the commented R2 or MSG91 variables yet.
4. Deploy. Vercel builds the Next.js app; optional integrations do not need credentials for the build.
