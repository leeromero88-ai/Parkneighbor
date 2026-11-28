import type { Express } from "express";
import type { Server } from "http";
import { setupAuth, registerAuthRoutes } from "./replit_integrations/auth";
import {
  storage,
  BookingConflictError,
  TRANSACTION_FEE_CENTS,
  CHECKOUT_SESSION_TTL_SECONDS,
} from "./storage";
import { api } from "@shared/routes";
import { z } from "zod";
import { insertListingSchema, checkoutRequestSchema } from "@shared/schema";
import { getUncachableStripeClient, getStripePublishableKey } from "./stripeClient";
import { confirmPaidCheckoutSession } from "./bookingConfirmation";
import multer from "multer";
import path from "path";
import fs from "fs";

const uploadsDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadsDir,
    filename: (req, file, cb) => {
      const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
      const ext = path.extname(file.originalname);
      cb(null, `listing-${uniqueSuffix}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Only JPEG, PNG, WebP, and GIF images are allowed"));
    }
  },
});

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // Setup Replit Auth first
  await setupAuth(app);
  registerAuthRoutes(app);

  // === Listings Routes ===

  app.get(api.listings.list.path, async (req, res) => {
    const listings = await storage.getListings();
    res.json(listings);
  });

  app.get(api.listings.get.path, async (req, res) => {
    const id = Number(req.params.id);
    const listing = await storage.getListing(id);
    if (!listing) {
      return res.status(404).json({ message: "Listing not found" });
    }
    res.json(listing);
  });

  app.post(api.listings.create.path, async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    
    try {
      const userId = (req.user as any).claims.sub;
      const input = insertListingSchema.parse(req.body);
      const listing = await storage.createListing({ ...input, userId });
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

  // Serve uploaded images
  app.use('/uploads', (await import('express')).default.static(uploadsDir));

  // Image upload endpoint
  app.post('/api/upload', (req, res, next) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    next();
  }, (req, res, next) => {
    upload.single('image')(req, res, (err) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ message: "Image must be under 5MB" });
        }
        return res.status(400).json({ message: "Upload error: " + err.message });
      }
      if (err) {
        return res.status(400).json({ message: err.message });
      }
      next();
    });
  }, (req, res) => {
    if (!req.file) {
      return res.status(400).json({ message: "No image uploaded" });
    }
    const imageUrl = `/uploads/${req.file.filename}`;
    res.json({ imageUrl });
  });

  // Get current user's listings
  app.get('/api/my-listings', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    const userId = (req.user as any).claims.sub;
    const userListings = await storage.getListingsByUser(userId);
    res.json(userListings);
  });

  // Delete a listing (only the owner can delete)
  app.delete('/api/listings/:id', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    const userId = (req.user as any).claims.sub;
    const id = Number(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({ message: "Invalid listing ID" });
    }

    const listing = await storage.getListing(id);
    if (!listing || listing.userId !== userId) {
      return res.status(404).json({ message: "Listing not found or you don't own it" });
    }

    if (listing.imageUrl && listing.imageUrl.startsWith('/uploads/')) {
      const filePath = path.join(uploadsDir, path.basename(listing.imageUrl));
      try { fs.unlinkSync(filePath); } catch {}
    }

    const deleted = await storage.deleteListing(id, userId);
    if (!deleted) {
      return res.status(404).json({ message: "Failed to delete listing" });
    }
    res.json({ success: true });
  });

  // === Bookings Routes ===

  app.get(api.bookings.list.path, async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    
    const userId = (req.user as any).claims.sub;
    const bookings = await storage.getBookingsByUser(userId);
    res.json(bookings);
  });

  app.get('/api/bookings/:id', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    
    const userId = (req.user as any).claims.sub;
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

  // === Stripe Connect Routes ===

  app.get('/api/stripe/connect/status', async (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    try {
      const userId = (req.user as any).claims.sub;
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
      const userId = (req.user as any).claims.sub;
      const user = await storage.getUser(userId);

      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      if (user.stripeAccountId && user.stripeAccountStatus === 'active') {
        return res.json({ alreadyActive: true });
      }

      const stripe = await getUncachableStripeClient();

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

      const baseUrl = `https://${process.env.REPLIT_DOMAINS?.split(',')[0]}`;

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
      const userId = (req.user as any).claims.sub;
      const user = await storage.getUser(userId);

      if (!user || !user.stripeAccountId) {
        return res.json({ status: 'not_started' });
      }

      const stripe = await getUncachableStripeClient();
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
  
  app.get('/api/stripe/publishable-key', async (req, res) => {
    try {
      const publishableKey = await getStripePublishableKey();
      res.json({ publishableKey });
    } catch (error) {
      console.error('Error getting Stripe publishable key:', error);
      res.status(500).json({ message: 'Payment system unavailable' });
    }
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
    const { listingId, startTime, endTime } = parsed.data;

    if (endTime <= startTime) {
      return res.status(400).json({ message: "End time must be after start time" });
    }
    // A window that's already underway can still be booked, but not one that has ended.
    if (endTime <= new Date()) {
      return res.status(400).json({ message: "This time window has already ended" });
    }

    try {
      const listing = await storage.getListing(listingId);
      if (!listing) {
        return res.status(404).json({ message: "Listing not found" });
      }

      if (startTime < listing.availableFrom || endTime > listing.availableTo) {
        return res.status(400).json({ message: "Requested time is outside this listing's availability" });
      }

      const host = await storage.getUser(listing.userId);
      if (!host || !host.stripeAccountId) {
        return res.status(400).json({ message: "This host hasn't set up payouts yet. Please try another listing." });
      }

      const stripe = await getUncachableStripeClient();

      if (host.stripeAccountStatus !== 'active') {
        const account = await stripe.accounts.retrieve(host.stripeAccountId);
        if (account.charges_enabled && account.payouts_enabled) {
          await storage.updateStripeAccountStatus(host.id, 'active');
        } else {
          return res.status(400).json({ message: "This host hasn't finished setting up payouts yet. Please try another listing." });
        }
      }

      const userId = (req.user as any).claims.sub;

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
        booking = await storage.createPendingBooking({ listingId, userId, startTime, endTime });
      } catch (err) {
        if (err instanceof BookingConflictError) {
          return res.status(409).json({ message: err.message });
        }
        throw err;
      }

      const baseUrl = `https://${process.env.REPLIT_DOMAINS?.split(',')[0]}`;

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
                  description: `Parking at ${listing.address}`,
                },
                unit_amount: listing.price + TRANSACTION_FEE_CENTS,
              },
              quantity: 1,
            },
          ],
          mode: 'payment',
          expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_SESSION_TTL_SECONDS,
          payment_intent_data: {
            application_fee_amount: TRANSACTION_FEE_CENTS,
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

      const stripe = await getUncachableStripeClient();
      const session = await stripe.checkout.sessions.retrieve(session_id);

      if (session.payment_status !== 'paid') {
        return res.json({ success: false, message: 'Payment not completed' });
      }

      const metadata = session.metadata;
      const userId = (req.user as any).claims.sub;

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

  // Seed data function
  async function seedDatabase() {
    const listings = await storage.getListings();
    if (listings.length === 0) {
      console.log("Database seeded with initial structure.");
    }
  }

  await seedDatabase();

  return httpServer;
}
