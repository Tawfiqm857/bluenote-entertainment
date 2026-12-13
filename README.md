# BlueNote Entertainment

A Vite + JavaScript music streaming app using Supabase.

## Included
- Email/password authentication and listener profiles
- Published track discovery and genre filtering
- Private audio playback using short-lived signed URLs
- Listener likes and saved library
- Artist application through `submit_artist_application`
- Approved artist dashboard with track uploads and real view analytics
- Qualified playback view recording through `record_track_view`
- USD-only estimated earnings display (only when the platform rate is configured)
- Withdrawals and account actions remain disabled

## Requirements
- Node.js 20+
- Existing BlueNote Supabase project and schema

## Setup
1. Copy `.env.example` to `.env`.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
3. Run `npm install`.
4. Run `npm run dev` to develop locally.
5. Run `npm run build` before deployment.

## Qualified view rule
The player records a view after the listener has played at least 10 seconds and up to 30 seconds depending on track duration (50% of the track, capped at 30 seconds). The backend validates this threshold and stores a unique playback session. Artist self-plays are excluded. This is a basic anti-inflation measure, not a complete fraud-detection system.

## Storage
The app expects the existing `track-audio` private bucket and `track-covers` public bucket, with the existing upload/read policies. Audio uploads are limited in the interface to 50 MB and artwork to 5 MB.

## Important production notes
- No demo/mock records are inserted.
- No Supabase service-role key is used in the browser.
- Do not commit `.env`.
- The payout rate is intentionally unset until the platform owner decides it.
- The app does not initiate withdrawals or account actions.
- A real administrator account still needs to be assigned securely in Supabase.
- Test signup, login, track playback, artist approval, uploads, view recording and analytics using dedicated test accounts before launch.
- Supabase leaked-password protection and remaining security-linter findings should be reviewed before public launch.

## Authentication and administration updates
- Sign-in now accepts an email address or username. Username sign-in uses the Supabase `username-login` Edge Function; passwords are verified by Supabase Auth and account email addresses are not returned to the browser.
- The admin account username is `bluenoteadmin`.
- Admin users see an Admin navigation item with pending artist applications, track moderation, and a read-only withdrawal request queue.
- Admin review actions use the existing `review_artist_application` and `review_track` database RPCs.
- The Supabase project must have the `username-login` Edge Function deployed and the admin-only withdrawal read policy applied.
