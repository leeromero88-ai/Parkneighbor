# ParkNeighbor

A parking marketplace for game days at Hard Rock Stadium. Neighbors list their driveways and spare spots; drivers find and book them, and hosts get paid out automatically.

**Live demo:** https://parkneighbor.vercel.app (Stripe test mode: use card `4242 4242 4242 4242`, any future date, any CVC)

![Find parking](docs/screenshots/find-parking.png)
![Listing details](docs/screenshots/listing-details.png)
![Choose your event](docs/screenshots/choose-event.png)
![Event calendar](docs/screenshots/event-calendar.png)
![Booking confirmed](docs/screenshots/booking-confirmed.png)

## What it does

- **Drivers** browse spots near the stadium, pick the event they are going to, and pay by card.
- **Stadium events.** An events table (concerts and Dolphins home games) drives everything. Find Parking has an event filter, a search by address or street, and a month calendar with the event days marked. Each card shows the next event and how many spaces are left for it.
- **Book by event.** Drivers choose an event in the booking dialog; the parking window (8 AM to midnight for concerts, 8 AM to 8 PM for games) is set by the server from that event, not typed by the user.
- **Event admin.** Admins add, edit and delete stadium events from a page in the app; the parking window is worked out from the event's date and type.
- **Several spaces per listing.** A host can offer up to 50 spaces. Capacity is counted per event, so a driveway with 4 spaces can show "3 of 4 left" for one game and "4 of 4 left" for the next, and "Sold out" when an event is full.
- **Hosts** sign in with Google, list a spot with a photo, connect a bank account through Stripe Connect, and get paid when a driver books.
- **Maps.** Every listing shows a map with the walking and biking route to the stadium, with distance and time, plus a link that opens Google Maps directions.
- **Editing.** Hosts can edit a listing's title, description and address, and relist it for the next game. A removed listing that has bookings is archived, so payment history stays intact.
- **No overbooking.** A space is held while the driver checks out. Bookings beyond a listing's capacity for that event are refused, and if two drivers somehow pay for the same slot, the later one is refunded automatically.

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
1. The driver picks a spot and an event. The server creates a *pending* booking that holds one space for that event and starts a Stripe Checkout session.
2. After payment, the booking is confirmed by the Stripe webhook (and by the success page as a fallback).
3. If the event filled up in the meantime, the payment is refunded automatically.
4. The host's share goes to their connected bank account; the platform keeps a 10% service fee from the driver (minimum $3.00) plus a 10% commission from the host. Percentages live in `shared/fees.ts`.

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
docs/            Screenshots, events.sql (creates and seeds the events table) pedicab.sql (adds the pedicab price column to bookings; paused feature, column kept) and host-contact.sql (adds the host phone and arrival instructions to listings)
```

## Run it locally

1. `npm install`
2. Copy `.env.example` to `.env` and fill it in. The server refuses to start and lists anything missing.
3. `npm run db:push` to create the tables.
4. `npm run dev`, then open http://localhost:5000.
5. For Stripe webhooks locally: `stripe listen --forward-to localhost:5000/api/stripe/webhook`, and put the printed `whsec_...` in `STRIPE_WEBHOOK_SECRET`.

Optional: set `ADMIN_EMAILS` (comma-separated) to the Google emails that may manage events.

Production: `npm run build && npm start`, or deploy to Vercel (see `vercel.json`).

## Notes

- Prices are stored in cents. Dates are stored as timestamps (UTC).
- Hosts leave a phone number and optional arrival instructions when listing. The server hides both from public listing responses and from unpaid bookings; a driver sees them only on a confirmed booking (Booking Confirmed and My Bookings). Listings created before this feature have no phone, and drivers see "the host didn't leave a contact number".
- Admins manage stadium events at `/admin/events` (menu: Manage Events). Access is limited to the emails in `ADMIN_EMAILS` and is enforced on the server. An event that has bookings can be renamed but not deleted or moved. `docs/events.sql` holds the original seed data.
- A booking holds a space while it is confirmed, or pending for less than 35 minutes.
- Google sign-in works with any OIDC provider by changing the `OIDC_*` settings, so it can move to Amazon Cognito later.
- Listing addresses are geocoded on the server when a listing is created or its address is edited. Older listings get their coordinates the first time they are opened.
- Pedicab rides are paused until the local rules for operating them are confirmed. The code and the `pedicab_price` column stay in the project (old bookings still display), but the app no longer offers them: new listings are parking only, and the server ignores any pedicab request. Route guidance to the stadium is walking and biking only.
- The domain is configured only in `APP_URL`.
- The Stripe webhook listens for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, and `checkout.session.expired`.

## Roadmap

- Cancel a booking with a refund
- Pedicab rides, once permits and insurance rules are confirmed
- Import stadium events automatically from a schedule source (daily job), keeping the admin screen for corrections
- Stadium gate picker, so routes end at the right entrance
- Custom domain (parkneighbor.app)
- Move hosting to AWS (ECS Fargate, RDS, Cognito, CloudFront)
- Host dashboard with earnings and payout history
- Reviews and ratings
