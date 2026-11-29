# ParkNeighbor

A parking marketplace for game days at Hard Rock Stadium. Neighbors list their driveways and spare spots; drivers find and book them, and hosts get paid out automatically.

**Live demo:** https://parkneighbor.vercel.app (Stripe test mode: use card `4242 4242 4242 4242`, any future date, any CVC)

![Find parking](docs/screenshots/find-parking.png)
![Listing details](docs/screenshots/listing-details.png)
![Booking confirmed](docs/screenshots/booking-confirmed.png)

## What it does

- **Drivers** browse spots near the stadium, reserve one, and pay by card.
- **Hosts** sign in with Google, list a spot with a photo, connect a bank account through Stripe Connect, and get paid when a driver books.
- **Maps.** Every listing shows a map with the walking and biking route to the stadium, with distance and time, plus a link that opens Google Maps directions.
- **Parking, transport, or both.** Hosts choose what they offer: parking, pedicab rides to the stadium (seats and price per ride), or both.
- **Editing.** Hosts can edit a listing's title, description and address, and relist it for the next game. A removed listing that has bookings is archived, so payment history stays intact.
- **No double bookings.** A slot is held while the driver checks out. Overlapping bookings are refused, and if two drivers somehow pay for the same slot, the later one is refunded automatically.

## Tech stack

| Area | Tools |
|---|---|
| Frontend | React, Vite, TypeScript, Tailwind CSS, shadcn/ui, wouter, TanStack Query |
| Backend | Node.js, Express, TypeScript, Zod validation |
| Database | PostgreSQL on Neon, Drizzle ORM |
| Auth | Google sign-in through OpenID Connect, server-side sessions |
| Payments | Stripe Checkout, Stripe Connect (Express accounts, destination charges), webhooks |
| Maps | Leaflet with OpenStreetMap tiles, routing from the public OpenStreetMap routing servers, addresses geocoded with Nominatim (no API keys) |
| Storage | Amazon S3, photos uploaded straight from the browser with presigned URLs |
| Hosting | Vercel (static client plus a serverless API), daily cron to prune sessions |
| Security | helmet headers, rate limiting, schema validation on every request, secrets only in environment variables |

## How it fits together

```mermaid
flowchart LR
    B[Browser<br/>React app] -->|API calls| A[Express API<br/>Vercel Function]
    B -->|presigned PUT| S3[(Amazon S3<br/>listing photos)]
    A --> DB[(Neon Postgres)]
    A -->|create Checkout session| ST[Stripe]
    B -->|pay| ST
    ST -->|webhook: payment completed| A
    A -->|confirm booking, or refund if slot was taken| DB
    ST -->|payout| H[Host bank account]
    B -->|sign in| G[Google OIDC]
    G --> A
```

**Booking flow**
1. The driver picks a spot. The server creates a *pending* booking that holds the slot and starts a Stripe Checkout session.
2. After payment, the booking is confirmed by the Stripe webhook (and by the success page as a fallback).
3. If the slot was taken in the meantime, the payment is refunded automatically.
4. The host's share goes to their connected bank account; the platform keeps a $4.00 fee per booking.

## Project structure

```
client/          React frontend (pages, components, hooks)
server/          Express backend
  app.ts           configured Express app (security, routes)
  routes.ts        API endpoints
  storage.ts       database operations
  uploads.ts       S3 presigned uploads
  bookingConfirmation.ts   confirms paid sessions, refunds conflicts
  webhookHandlers.ts       Stripe webhook
shared/          Drizzle schema and types shared by client and server
api/             Vercel Function entry
script/          Build script
```

## Run it locally

1. `npm install`
2. Copy `.env.example` to `.env` and fill it in. The server refuses to start and lists anything missing.
3. `npm run db:push` to create the tables.
4. `npm run dev`, then open http://localhost:5000.
5. For Stripe webhooks locally: `stripe listen --forward-to localhost:5000/api/stripe/webhook`, and put the printed `whsec_...` in `STRIPE_WEBHOOK_SECRET`.

Production: `npm run build && npm start`, or deploy to Vercel (see `vercel.json`).

## Notes

- Prices are stored in cents. Dates are stored as timestamps.
- Google sign-in works with any OIDC provider by changing the `OIDC_*` settings, so it can move to Amazon Cognito later.
- Listing addresses are geocoded on the server when a listing is created or its address is edited. Older listings get their coordinates the first time they are opened.
- Booking a pedicab ride is not available yet. Transport-only listings are shown but cannot be booked.
- The domain is configured only in `APP_URL`.
- The Stripe webhook listens for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, and `checkout.session.expired`.

## Roadmap

- Listings with several spaces, so one driveway can take multiple cars and show "sold out" when full
- Book a pedicab ride as an add-on to a parking reservation
- Pick a date and time when booking, and cancel with a refund
- Stadium gate picker, so routes end at the right entrance
- Custom domain (parkneighbor.app)
- Move hosting to AWS (ECS Fargate, RDS, Cognito, CloudFront)
- Host dashboard with earnings and payout history
- Reviews and ratings
