# ParkNeighbor

A parking marketplace app that connects drivers looking for parking near Hard Rock Stadium with neighbors offering their driveways and parking spaces.

## Overview
- **Purpose**: Help drivers find affordable, convenient parking near Hard Rock Stadium while allowing neighbors to earn money from their unused parking spaces.
- **Target Users**: Event-goers (drivers) and local homeowners (hosts)

## Project Structure
```
client/                  # React frontend (Vite)
├── src/
│   ├── assets/         # Static assets (logo.png)
│   ├── components/     # Reusable UI components
│   ├── pages/          # Page components
│   ├── hooks/          # Custom React hooks
│   └── lib/            # Utility functions
server/                  # Express backend
├── app.ts              # createApp(): the configured Express app
├── index.ts            # Long-running server (local dev, AWS)
├── vercel.ts           # Vercel Function entry (bundled to dist/vercel.cjs)
├── config.ts           # All environment settings, validated at startup
├── auth/               # Google sign-in (OpenID Connect) + sessions
├── routes.ts           # API endpoints
├── storage.ts          # Database operations
├── uploads.ts          # Listing photos (S3 presigned uploads)
├── bookingConfirmation.ts # Confirms paid Stripe sessions, refunds conflicts
├── webhookHandlers.ts  # Stripe webhook
└── db.ts               # Database connection
api/index.js             # Vercel Function wrapper (loads dist/vercel.cjs)
shared/                  # Shared types and schemas
├── schema.ts           # Drizzle ORM schemas
├── routes.ts           # API contract definitions
└── models/             # Auth models
```

## Running
1. Copy `.env.example` to `.env` and fill it in. The server refuses to start
   and lists anything missing.
2. `npm run db:push` to create or update the database tables.
3. `npm run dev`, then open http://localhost:5000.
4. For Stripe webhooks locally:
   `stripe listen --forward-to localhost:5000/api/stripe/webhook`.
   Put the printed `whsec_...` in `STRIPE_WEBHOOK_SECRET`.

Production: `npm run build && npm start` (AWS/containers) or deploy to
Vercel, which uses `vercel.json`.

## Recent Changes
- 2026-01-19: Initial build with Replit Auth
- 2026-01-19: Renamed app to "ParkNeighbor"
- 2026-01-19: Added custom logo
- 2026-01-19: Integrated Stripe payments with $4.00 transaction fee
- 2026-01-19: Added Terms of Service, liability disclaimers, and footer
- 2026-01-19: Added About Us page with company info, how it works, and contact section
- 2026-02-21: Added Stripe Connect for host payouts (Express accounts, destination charges)

## User Preferences
- App name: ParkNeighbor
- Target location: Hard Rock Stadium area
- Transaction fee: $4.00 per booking (charged to drivers)

## Technical Notes
- Google sign-in through OpenID Connect (any OIDC provider works by changing
  `OIDC_ISSUER_URL` / client ID / secret, e.g. Amazon Cognito later). Users get
  an app-owned ID, and `users.auth_subject` stores the provider's ID. A new
  provider's login is linked to an existing user by verified email.
- PostgreSQL database for data storage
- Price stored in cents (integer)
- All dates stored as timestamps
- The domain is configured only in `APP_URL`
- Listing photos are uploaded by the browser straight to S3 (presigned POST, 5 MB max)
- Stripe integration for payments:
  - Webhook at /api/stripe/webhook, verified with `STRIPE_WEBHOOK_SECRET`.
    Subscribe it to `checkout.session.completed`,
    `checkout.session.async_payment_succeeded` and `checkout.session.expired`.
  - $4.00 (400 cents) transaction fee added to each booking
  - A slot is held as a "pending" booking during checkout and confirmed only
    after payment (verify page or webhook). Overlapping bookings are refused,
    and a paid booking that loses a race is refunded automatically.
  - Stripe Connect (Express accounts) for host payouts:
    - Hosts onboard at /host/onboarding, linking bank accounts through Stripe
    - Users table has stripeAccountId and stripeAccountStatus fields
    - Checkout uses destination charges: total charge = listing price + $4.00 fee
    - application_fee_amount = $4.00 (kept by platform), remainder goes to host
    - Hosts can create listings without onboarding, but bookings are blocked until active
    - Routes: GET /api/stripe/connect/status, POST /api/stripe/connect/create-account, GET /api/stripe/connect/verify
