import type { Express } from "express";
import { setupAuth, registerAuthRoutes, getUserId } from "./auth";
import {
  storage,
  BookingConflictError,
  CHECKOUT_SESSION_TTL_SECONDS,
} from "./storage";
import { api } from "@shared/routes";
import { calculateFees } from "@shared/fees";
import { z } from "zod";
import { insertListingSchema, checkoutRequestSchema, adminEventInputSchema, isValidPhone } from "@shared/schema";
import { authStorage } from "./auth";
import { isAdminEmail } from "./admin";
import { computeEventTimes } from "./events";
import { getStripe, getStripePublishableKey } from "./stripeClient";
import { confirmPaidCheckoutSession, refundCancelledBooking } from "./bookingConfirmation";
import { decideCancellation } from "@shared/cancellation";
import { getConfig } from "./config";
import { geocodeAddress } from "./geocode";
import {
  ALLOWED_IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  createListingImageUpload,
  deleteListingImage,
  isOwnedImageUrl,
} from "./uploads";
import { pool } from "./db";

const imageUploadRequestSchema = z.object({
  contentType: z.enum(ALLOWED_IMAGE_TYPES as [string, ...string[]], {
    errorMap: () => ({ message: "Only JPEG, PNG, WebP, and GIF images are allowed" }),
  }),
  size: z
    .number()
    .int()
    .min(1)
    .max(MAX_IMAGE_BYTES, { message: "Image must be under 5MB" }),
});

export async function registerRoutes(app: Express): Promise<void> {
  const { APP_URL, CRON_SECRET } = getConfig();

  // Login must be set up before any route that checks req.isAuthenticated().
  await setupAuth(app);
  registerAuthRoutes(app);

  // === Listings Routes ===

  app.get(api.listings.list.path, async (req, res) => {
    const eventId = Number(req.query.eventId);
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const listings = await storage.getListings({
      eventId: Number.isInteger(eventId) && eventId > 0 ? eventId : undefined,
      search,
    });
    res.json(listings);
  });

  app.get(api.listings.get.path, async (req, res) => {
    const id = Number(req.params.id);
    const listing = await storage.getListing(id);
    if (!listing || listing.archivedAt) {
      return res.status(404).json({ message: "Listing not found" });
    }
    // Listings created before maps existed get their coordinates the first
    // time someone opens them.
    if (!listing.latitude || !listing.longitude) {
      const coords = await geocodeAddress(listing.address);
      if (coords) {
        await storage.setListingCoordinates(listing.id, coords.latitude, coords.longitude);
        return res.json({ ...listing, ...coords });
      }
    }
    res.json(listing);
  });

  app.post(api.listings.create.path, async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    
    try {
      const userId = getUserId(req);
      const parsedInput = insertListingSchema.parse(req.body);
      // Pedicab rides are paused: only parking listings can be created.
      if (!parsedInput.offersParking) {
        return res.status(400).json({ message: "Only parking listings are available right now.", field: "offersParking" });
      }
      const input = {
        ...parsedInput,
        arrivalInstructions: parsedInput.arrivalInstructions?.trim() || null,
        offersTransport: false,
        transportSeats: null,
        transportPrice: null,
      };
      if (input.imageUrl && !isOwnedImageUrl(input.imageUrl, userId)) {
        return res.status(400).json({ message: "Invalid image", field: "imageUrl" });
      }
      const coords = await geocodeAddress(input.address);
      const listing = await storage.createListing({
        ...input,
        imageUrl: input.imageUrl || null,
        latitude: coords?.latitude ?? null,
        longitude: coords?.longitude ?? null,
        userId,
      });
      res.status(201).json(listing);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.errors[0].message,
          field: err.errors[0].path.join('.')
        });
      }
      throw err;
    }
  });

  // Returns a short-lived presigned S3 PUT. The browser uploads the photo
  // straight to S3; the signature pins its content type and size (max 5 MB).
  app.post('/api/upload', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    const parsed = imageUploadRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0].message });
    }
    try {
      const upload = await createListingImageUpload(getUserId(req), parsed.data.contentType, parsed.data.size);
      res.json(upload);
    } catch (error) {
      console.error('Upload presign error:', error);
      res.status(500).json({ message: "Image uploads are unavailable right now" });
    }
  });

  // Get current user's listings
  app.get('/api/listings/:id/events', async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ message: "Invalid listing id" });
    res.json(await storage.getListingEvents(id));
  });

  app.get('/api/events', async (_req, res) => {
    res.json(await storage.getUpcomingEvents());
  });

  // === Admin: stadium events ===
  // Checked on the server for every call; hiding the page is not enough.
  const requireAdmin = async (req: any, res: any): Promise<boolean> => {
    if (!req.isAuthenticated()) {
      res.status(401).json({ message: "Unauthorized" });
      return false;
    }
    const user = await authStorage.getUser(getUserId(req));
    if (!user || !isAdminEmail(user.email)) {
      res.status(403).json({ message: "Not allowed" });
      return false;
    }
    return true;
  };

  const parseEventId = (raw: string) => {
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
  };

  app.get('/api/admin/events', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    res.json(await storage.getAllEvents());
  });

  app.post('/api/admin/events', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const parsed = adminEventInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0].message });
    }
    const { name, date, kind, startTime } = parsed.data;
    const times = computeEventTimes(date, kind, startTime || undefined);
    res.status(201).json(await storage.createEvent({ name, ...times }));
  });

  app.put('/api/admin/events/:id', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const id = parseEventId(req.params.id);
    if (!id) return res.status(400).json({ message: "Invalid event id" });
    const parsed = adminEventInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0].message });
    }
    const existing = await storage.getEvent(id);
    if (!existing) return res.status(404).json({ message: "Event not found" });
    const { name, date, kind, startTime } = parsed.data;
    const times = computeEventTimes(date, kind, startTime || undefined);
    // Bookings were made for this exact parking window, so it can't move.
    const moved =
      times.windowStart.getTime() !== existing.windowStart.getTime() ||
      times.windowEnd.getTime() !== existing.windowEnd.getTime();
    if (moved && (await storage.countEventBookings(id)) > 0) {
      return res.status(409).json({ message: "This event has bookings, so its date and type can't change. You can still rename it." });
    }
    res.json(await storage.updateEvent(id, { name, ...times }));
  });

  app.delete('/api/admin/events/:id', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const id = parseEventId(req.params.id);
    if (!id) return res.status(400).json({ message: "Invalid event id" });
    if ((await storage.countEventBookings(id)) > 0) {
      return res.status(409).json({ message: "This event has bookings and can't be deleted." });
    }
    const ok = await storage.deleteEvent(id);
    if (!ok) return res.status(404).json({ message: "Event not found" });
    res.status(204).end();
  });

  app.get('/api/my-listings', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    const userId = getUserId(req);
    const userListings = await storage.getListingsByUser(userId);
    res.json(userListings);
  });

  // Delete a listing (only the owner can delete)
  app.delete('/api/listings/:id', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    const userId = getUserId(req);
    const id = Number(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({ message: "Invalid listing ID" });
    }

    const listing = await storage.getListing(id);
    if (!listing || listing.userId !== userId) {
      return res.status(404).json({ message: "Listing not found or you don't own it" });
    }

    let deleted: boolean;
    try {
      deleted = await storage.deleteListing(id, userId);
    } catch (err: any) {
      // 23503 = foreign key violation: the listing has bookings attached.
      // Keep the history and just hide the listing.
      if (err?.code === "23503" || err?.cause?.code === "23503") {
        await storage.archiveListing(id, userId);
        return res.json({ success: true, archived: true });
      }
      throw err;
    }
    if (!deleted) {
      return res.status(404).json({ message: "Failed to delete listing" });
    }
    // Only after the row is gone, so a failed delete never leaves a listing
    // pointing at a missing photo.
    if (listing.imageUrl) {
      await deleteListingImage(listing.imageUrl, userId);
    }
    res.json({ success: true });
  });

  // Re-open a listing for new dates (e.g. the next game). Owner only.
  app.patch('/api/listings/:id/dates', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    const userId = getUserId(req);
    const id = Number(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({ message: "Invalid listing ID" });
    }
    const parsed = z.object({
      availableFrom: z.coerce.date(),
      availableTo: z.coerce.date(),
    }).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Please choose valid dates" });
    }
    const { availableFrom, availableTo } = parsed.data;
    if (availableTo <= availableFrom) {
      return res.status(400).json({ message: "'Available To' must be after 'Available From'" });
    }
    if (availableTo <= new Date()) {
      return res.status(400).json({ message: "These dates are already in the past" });
    }

    const listing = await storage.getListing(id);
    if (!listing || listing.archivedAt || listing.userId !== userId) {
      return res.status(404).json({ message: "Listing not found or you don't own it" });
    }
    if (await storage.hasBookingsInWindow(id, availableFrom, availableTo)) {
      return res.status(409).json({ message: "A booking already exists in these dates. Pick different dates." });
    }
    const updated = await storage.updateListingDates(id, userId, availableFrom, availableTo);
    res.json(updated);
  });

  // Edit a listing's text details. Owner only. Photo, price and dates are not touched.
  app.patch('/api/listings/:id/details', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    const userId = getUserId(req);
    const id = Number(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({ message: "Invalid listing ID" });
    }
    const parsed = z.object({
      title: z.string().trim().min(1, "Title is required").max(120, "Title is too long"),
      description: z.string().trim().min(1, "Description is required").max(2000, "Description is too long"),
      address: z.string().trim().min(1, "Address is required").max(200, "Address is too long"),
      contactPhone: z.string().trim().refine(isValidPhone, "Enter a valid phone number, for example (305) 555-0123"),
      arrivalInstructions: z.string().trim().max(500, "Keep arrival instructions under 500 characters").nullish(),
    }).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0].message });
    }
    const { title, description, address, contactPhone } = parsed.data;
    const arrivalInstructions = parsed.data.arrivalInstructions?.trim() || null;

    const listing = await storage.getListing(id);
    if (!listing || listing.archivedAt || listing.userId !== userId) {
      return res.status(404).json({ message: "Listing not found or you don't own it" });
    }

    // A new address needs new map coordinates. If lookup fails they are left
    // empty and filled in the next time someone opens the listing.
    let latitude = listing.latitude;
    let longitude = listing.longitude;
    if (address !== listing.address) {
      const coords = await geocodeAddress(address);
      latitude = coords?.latitude ?? null;
      longitude = coords?.longitude ?? null;
    }

    const updated = await storage.updateListingDetails(id, userId, { title, description, address, latitude, longitude, contactPhone, arrivalInstructions });
    res.json(updated);
  });

  // === Bookings Routes ===

  app.get(api.bookings.list.path, async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    
    const userId = getUserId(req);
    const bookings = await storage.getBookingsByUser(userId);
    res.json(bookings);
  });

  app.get('/api/bookings/:id', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    
    const userId = getUserId(req);
    const id = Number(req.params.id);
    
    if (isNaN(id)) {
      return res.status(400).json({ message: "Invalid booking ID" });
    }
    
    const booking = await storage.getBookingById(id, userId);
    if (!booking) {
      return res.status(404).json({ message: "Booking not found" });
    }
    
    res.json(booking);
  });

  // Bookings on the logged-in host's own listings (that haven't ended), so
  // they can see and cancel them.
  app.get('/api/host/bookings', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    res.json(await storage.getBookingsForHost(getUserId(req)));
  });

  // Cancel a confirmed booking. The driver or the host of the listing can do
  // it (see shared/cancellation.ts for the refund rules). A driver cancelling
  // inside the no-refund window must send { confirmNoRefund: true }.
  app.post('/api/bookings/:id/cancel', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ message: "Invalid booking ID" });
    }
    const confirmNoRefund = req.body?.confirmNoRefund === true;

    try {
      const userId = getUserId(req);
      const found = await storage.getBookingForCancel(id);
      const isDriver = found?.booking.userId === userId;
      const isHost = found?.hostId === userId;
      // Same answer for "doesn't exist" and "not yours", so ids can't be probed.
      if (!found || (!isDriver && !isHost)) {
        return res.status(404).json({ message: "Booking not found" });
      }

      const { booking } = found;
      // If the same person is both driver and host (booked their own spot), treat
      // them as the driver so the 24-hour refund rule applies.
      const decision = decideCancellation(booking, isDriver ? "driver" : "host");
      if (!decision.allowed) {
        return res.status(400).json({ message: decision.message });
      }
      if (!decision.refund && !confirmNoRefund) {
        return res.status(409).json({
          code: "NO_REFUND_CONFIRMATION_REQUIRED",
          message: "This booking starts in less than 24 hours, so cancelling it won't be refunded.",
        });
      }

      // Refund first. Stripe dedupes on the booking id, so if the status
      // update below fails, retrying the cancel never refunds twice.
      if (decision.refund) {
        await refundCancelledBooking(getStripe(), booking);
      }
      await storage.cancelConfirmedBooking(booking.id);

      res.json({ cancelled: true, refunded: decision.refund });
    } catch (error: any) {
      console.error('Cancel booking error:', error);
      res.status(500).json({ message: 'Failed to cancel booking' });
    }
  });

  // === Stripe Connect Routes ===

  app.get('/api/stripe/connect/status', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    try {
      const userId = getUserId(req);
      const user = await storage.getUser(userId);

      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      res.json({
        stripeAccountId: user.stripeAccountId,
        stripeAccountStatus: user.stripeAccountStatus || "not_started",
      });
    } catch (error: any) {
      console.error('Connect status error:', error);
      res.status(500).json({ message: 'Failed to get connect status' });
    }
  });

  app.post('/api/stripe/connect/create-account', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    try {
      const userId = getUserId(req);
      const user = await storage.getUser(userId);

      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      if (user.stripeAccountId && user.stripeAccountStatus === 'active') {
        return res.json({ alreadyActive: true });
      }

      const stripe = getStripe();

      let accountId = user.stripeAccountId;

      if (!accountId) {
        const account = await stripe.accounts.create({
          type: 'express',
          email: user.email || undefined,
          capabilities: {
            card_payments: { requested: true },
            transfers: { requested: true },
          },
          metadata: {
            parkneighbor_user_id: userId,
          },
        });
        accountId = account.id;
        await storage.updateStripeAccount(userId, accountId, 'pending');
      }

      const baseUrl = APP_URL;

      const accountLink = await stripe.accountLinks.create({
        account: accountId,
        refresh_url: `${baseUrl}/host/onboarding?refresh=true`,
        return_url: `${baseUrl}/host/onboarding/complete`,
        type: 'account_onboarding',
      });

      res.json({ url: accountLink.url });
    } catch (error: any) {
      console.error('Connect create account error:', error);
      res.status(500).json({ message: 'Failed to create connected account' });
    }
  });

  app.get('/api/stripe/connect/verify', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    try {
      const userId = getUserId(req);
      const user = await storage.getUser(userId);

      if (!user || !user.stripeAccountId) {
        return res.json({ status: 'not_started' });
      }

      const stripe = getStripe();
      const account = await stripe.accounts.retrieve(user.stripeAccountId);

      let status = 'pending';
      if (account.charges_enabled && account.payouts_enabled) {
        status = 'active';
      } else if (account.details_submitted) {
        status = 'pending_verification';
      }

      await storage.updateStripeAccountStatus(userId, status);

      res.json({
        status,
        chargesEnabled: account.charges_enabled,
        payoutsEnabled: account.payouts_enabled,
        detailsSubmitted: account.details_submitted,
      });
    } catch (error: any) {
      console.error('Connect verify error:', error);
      res.status(500).json({ message: 'Failed to verify account' });
    }
  });

  // === Stripe Payment Routes ===
  
  app.get('/api/stripe/publishable-key', (req, res) => {
    res.json({ publishableKey: getStripePublishableKey() });
  });

  app.post('/api/checkout', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const parsed = checkoutRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.errors[0];
      return res.status(400).json({ message: issue.message, field: issue.path.join('.') });
    }
    const { listingId, eventId } = parsed.data;

    const event = await storage.getEvent(eventId);
    if (!event) {
      return res.status(404).json({ message: "Event not found" });
    }
    // The booking covers the event's parking window, set by the server.
    const startTime = event.windowStart;
    const endTime = event.windowEnd;
    // A window that's already underway can still be booked, but not one that has ended.
    if (endTime <= new Date()) {
      return res.status(400).json({ message: "This time window has already ended" });
    }

    try {
      const listing = await storage.getListing(listingId);
      if (!listing || listing.archivedAt) {
        return res.status(404).json({ message: "Listing not found" });
      }
      if (!listing.offersParking) {
        return res.status(400).json({ message: "Booking transport-only listings isn't available yet." });
      }

      if (startTime < listing.availableFrom || endTime > listing.availableTo) {
        return res.status(400).json({ message: "Requested time is outside this listing's availability" });
      }

      const host = await storage.getUser(listing.userId);
      if (!host || !host.stripeAccountId) {
        return res.status(400).json({ message: "This host hasn't set up payouts yet. Please try another listing." });
      }

      const stripe = getStripe();

      if (host.stripeAccountStatus !== 'active') {
        const account = await stripe.accounts.retrieve(host.stripeAccountId);
        if (account.charges_enabled && account.payouts_enabled) {
          await storage.updateStripeAccountStatus(host.id, 'active');
        } else {
          return res.status(400).json({ message: "This host hasn't finished setting up payouts yet. Please try another listing." });
        }
      }

      const userId = getUserId(req);

      // If the driver backed out of an earlier checkout for this same slot,
      // release that hold so it doesn't block them. Expire its Stripe session
      // first so the old session can't be paid afterwards.
      const ownHolds = await storage.getActivePendingHoldsForUser(listingId, userId, startTime, endTime);
      for (const hold of ownHolds) {
        if (hold.stripeSessionId) {
          const oldSession = await stripe.checkout.sessions.retrieve(hold.stripeSessionId);
          if (oldSession.status === 'complete') continue; // paid; it's being confirmed
          if (oldSession.status === 'open') await stripe.checkout.sessions.expire(oldSession.id);
        }
        await storage.cancelPendingBooking(hold.id);
      }

      // Hold the slot before sending the driver to Stripe, so two drivers
      // can't both pay for the same window.
      let booking;
      try {
        booking = await storage.createPendingBooking({ listingId, userId, eventId, startTime, endTime });
      } catch (err) {
        if (err instanceof BookingConflictError) {
          return res.status(409).json({ message: err.message });
        }
        throw err;
      }

      const baseUrl = APP_URL;

      const fees = calculateFees(listing.price);
      let session;
      try {
        session = await stripe.checkout.sessions.create({
          payment_method_types: ['card'],
          line_items: [
            {
              price_data: {
                currency: 'usd',
                product_data: {
                  name: listing.title,
                  description: `Parking at ${listing.address} for ${event.name}`,
                },
                unit_amount: fees.total,
              },
              quantity: 1,
            },
          ],
          mode: 'payment',
          expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_SESSION_TTL_SECONDS,
          payment_intent_data: {
            application_fee_amount: fees.platformFee,
            transfer_data: {
              destination: host.stripeAccountId,
            },
          },
          success_url: `${baseUrl}/booking/success?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${baseUrl}/browse`,
          metadata: {
            bookingId: booking.id.toString(),
            listingId: listingId.toString(),
            userId,
            startTime: startTime.toISOString(),
            endTime: endTime.toISOString(),
          },
        });
      } catch (err) {
        await storage.cancelPendingBooking(booking.id);
        throw err;
      }

      const attached = await storage.attachStripeSession(booking.id, session.id);
      if (!attached) {
        // The hold was released while the session was being created (another
        // request from this driver for the same slot). Don't leave a payable session.
        await stripe.checkout.sessions.expire(session.id).catch(() => {});
        return res.status(409).json({ message: "Another checkout for this spot is in progress. Please try again." });
      }

      res.json({ url: session.url });
    } catch (error: any) {
      console.error('Checkout error:', error);
      res.status(500).json({ message: 'Failed to create checkout session' });
    }
  });

  app.get('/api/checkout/verify', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    try {
      const { session_id } = req.query;
      
      if (!session_id || typeof session_id !== 'string') {
        return res.status(400).json({ message: "Session ID is required" });
      }

      const stripe = getStripe();
      const session = await stripe.checkout.sessions.retrieve(session_id);

      if (session.payment_status !== 'paid') {
        return res.json({ success: false, message: 'Payment not completed' });
      }

      const metadata = session.metadata;
      const userId = getUserId(req);

      if (!metadata || !metadata.listingId || !metadata.startTime || !metadata.endTime) {
        return res.status(400).json({ message: "Invalid session metadata" });
      }

      if (metadata.userId !== userId) {
        return res.status(403).json({ message: "Session does not belong to this user" });
      }

      // Idempotent: safe even if the webhook already confirmed this session.
      const result = await confirmPaidCheckoutSession(stripe, session);
      res.json(result);
    } catch (error: any) {
      console.error('Verify checkout error:', error);
      res.status(500).json({ message: 'Failed to verify payment' });
    }
  });

  // === Scheduled jobs ===

  // Deletes expired login sessions. Vercel Cron calls this daily (see
  // vercel.json) with "Authorization: Bearer <CRON_SECRET>". On a long-running
  // server, connect-pg-simple prunes on its own, so this is only needed on Vercel.
  app.get('/api/cron/prune-sessions', async (req, res) => {
    if (!CRON_SECRET || req.headers.authorization !== `Bearer ${CRON_SECRET}`) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    try {
      const result = await pool.query('DELETE FROM "sessions" WHERE "expire" < NOW()');
      res.json({ deleted: result.rowCount ?? 0 });
    } catch (error) {
      console.error('Prune sessions error:', error);
      res.status(500).json({ message: 'Failed to prune sessions' });
    }
  });
}
