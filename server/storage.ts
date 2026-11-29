import { db } from "./db";
import { 
  listings, bookings, events, users,
  type Listing, type ListingWithSpots, type InsertListing, 
  type Booking, type InsertBooking, type StadiumEvent, 
  type BookingWithListing
} from "@shared/schema";
import type { User } from "@shared/models/auth";
import { eq, desc, and, or, lt, gt, ne, isNull, sql, count, getTableColumns, type SQL } from "drizzle-orm";

export const TRANSACTION_FEE_CENTS = 400;

// Stripe Checkout sessions are created with this lifetime (Stripe's minimum is
// 30 minutes). A pending booking keeps its slot a bit longer than that, so a
// slot is never released while its session can still be paid.
export const CHECKOUT_SESSION_TTL_SECONDS = 31 * 60;
const PENDING_HOLD_SQL = sql`interval '35 minutes'`;

export class BookingConflictError extends Error {
  constructor(message = "This spot is already booked for the selected time.") {
    super(message);
    this.name = "BookingConflictError";
  }
}

export type ConfirmSessionInput = {
  stripeSessionId: string;
  bookingId?: number;
  listingId: number;
  userId: string;
  startTime: Date;
  endTime: Date;
};

export type ConfirmSessionResult =
  | { outcome: "confirmed"; booking: Booking }
  | { outcome: "conflict" };

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Half-open interval overlap: [start, end) intersects [b.start, b.end)
function overlapsWindow(listingId: number, startTime: Date, endTime: Date): SQL {
  return and(
    eq(bookings.listingId, listingId),
    lt(bookings.startTime, endTime),
    gt(bookings.endTime, startTime),
  )!;
}

// A pending booking still holding its slot. The age is computed in SQL so that
// it compares against the same clock as created_at's defaultNow().
const isFreshPending: SQL = and(
  eq(bookings.status, "pending"),
  sql`${bookings.createdAt} > now() - ${PENDING_HOLD_SQL}`,
)!;

// Anything that blocks a new checkout: confirmed bookings and live holds.
const blocksSlot: SQL = or(eq(bookings.status, "confirmed"), isFreshPending)!;

// Spaces still free on a listing right now: its capacity minus the bookings
// (confirmed or live holds) overlapping its window. Computed in SQL so the
// list and detail pages share one definition.
// Columns are written out with the table name on purpose: Drizzle drops the
// table prefix in single-table selects, and inside the subquery a bare "id"
// would then mean bookings.id instead of listings.id.
const spotsLeftSql = sql<number>`greatest("listings"."spaces" - (
  select count(*) from bookings b
  where b.listing_id = "listings"."id"
    and b.start_time < "listings"."available_to"
    and b.end_time > "listings"."available_from"
    and (b.status = 'confirmed' or (b.status = 'pending' and b.created_at > now() - ${PENDING_HOLD_SQL}))
), 0)::int`;
const listingWithSpots = { ...getTableColumns(listings), spotsLeft: spotsLeftSql };

// Lock the listing row so concurrent bookings for the same listing serialize.
async function lockListing(tx: Tx, listingId: number): Promise<Listing | undefined> {
  const [listing] = await tx
    .select()
    .from(listings)
    .where(eq(listings.id, listingId))
    .for("update");
  return listing;
}

export interface IStorage {
  // Listings
  getListings(): Promise<ListingWithSpots[]>;
  getListingsByUser(userId: string): Promise<ListingWithSpots[]>;
  getListing(id: number): Promise<ListingWithSpots | undefined>;
  setListingCoordinates(id: number, latitude: string, longitude: string): Promise<void>;
  createListing(listing: InsertListing & { userId: string }): Promise<Listing>;
  deleteListing(id: number, userId: string): Promise<boolean>;
  archiveListing(id: number, userId: string): Promise<boolean>;
  updateListingDates(id: number, userId: string, availableFrom: Date, availableTo: Date): Promise<Listing | undefined>;
  updateListingDetails(
    id: number,
    userId: string,
    details: { title: string; description: string; address: string; latitude: string | null; longitude: string | null },
  ): Promise<Listing | undefined>;
  hasBookingsInWindow(listingId: number, startTime: Date, endTime: Date): Promise<boolean>;
  
  // Events
  getUpcomingEvents(): Promise<StadiumEvent[]>;

  // Bookings
  getBookingsByUser(userId: string): Promise<BookingWithListing[]>;
  getBookingById(id: number, userId: string): Promise<BookingWithListing | undefined>;
  getActivePendingHoldsForUser(listingId: number, userId: string, startTime: Date, endTime: Date): Promise<Booking[]>;
  createPendingBooking(booking: InsertBooking & { userId: string }): Promise<Booking>;
  attachStripeSession(bookingId: number, stripeSessionId: string): Promise<boolean>;
  cancelPendingBooking(bookingId: number): Promise<void>;
  cancelPendingBookingBySession(stripeSessionId: string): Promise<void>;
  confirmBookingForSession(input: ConfirmSessionInput): Promise<ConfirmSessionResult>;

  // Stripe Connect
  getUser(userId: string): Promise<User | undefined>;
  updateStripeAccount(userId: string, stripeAccountId: string, status: string): Promise<User | undefined>;
  updateStripeAccountStatus(userId: string, status: string): Promise<User | undefined>;
}

export class DatabaseStorage implements IStorage {
  async getListings(): Promise<ListingWithSpots[]> {
    return await db.select(listingWithSpots).from(listings).where(isNull(listings.archivedAt)).orderBy(desc(listings.createdAt));
  }

  async getListing(id: number): Promise<ListingWithSpots | undefined> {
    const [listing] = await db.select(listingWithSpots).from(listings).where(eq(listings.id, id));
    return listing;
  }

  async getListingsByUser(userId: string): Promise<ListingWithSpots[]> {
    return await db.select(listingWithSpots).from(listings).where(and(eq(listings.userId, userId), isNull(listings.archivedAt))).orderBy(desc(listings.createdAt));
  }

  async createListing(insertListing: InsertListing & { userId: string }): Promise<Listing> {
    const [listing] = await db.insert(listings).values(insertListing).returning();
    return listing;
  }

  async setListingCoordinates(id: number, latitude: string, longitude: string): Promise<void> {
    await db.update(listings).set({ latitude, longitude }).where(eq(listings.id, id));
  }

  async deleteListing(id: number, userId: string): Promise<boolean> {
    const result = await db.delete(listings).where(and(eq(listings.id, id), eq(listings.userId, userId))).returning();
    return result.length > 0;
  }

  async archiveListing(id: number, userId: string): Promise<boolean> {
    const result = await db.update(listings)
      .set({ archivedAt: new Date() })
      .where(and(eq(listings.id, id), eq(listings.userId, userId), isNull(listings.archivedAt)))
      .returning();
    return result.length > 0;
  }

  async updateListingDates(id: number, userId: string, availableFrom: Date, availableTo: Date): Promise<Listing | undefined> {
    const [listing] = await db.update(listings)
      .set({ availableFrom, availableTo })
      .where(and(eq(listings.id, id), eq(listings.userId, userId), isNull(listings.archivedAt)))
      .returning();
    return listing;
  }

  async updateListingDetails(
    id: number,
    userId: string,
    details: { title: string; description: string; address: string; latitude: string | null; longitude: string | null },
  ): Promise<Listing | undefined> {
    const [listing] = await db.update(listings)
      .set(details)
      .where(and(eq(listings.id, id), eq(listings.userId, userId), isNull(listings.archivedAt)))
      .returning();
    return listing;
  }

  // True if a confirmed booking or a live checkout hold overlaps the window.
  // Events that haven't finished yet, soonest first.
  async getUpcomingEvents(): Promise<StadiumEvent[]> {
    return await db.select().from(events).where(gt(events.windowEnd, new Date())).orderBy(events.windowStart);
  }

  async hasBookingsInWindow(listingId: number, startTime: Date, endTime: Date): Promise<boolean> {
    const rows = await db.select({ id: bookings.id })
      .from(bookings)
      .where(and(overlapsWindow(listingId, startTime, endTime), blocksSlot))
      .limit(1);
    return rows.length > 0;
  }

  async getBookingsByUser(userId: string): Promise<BookingWithListing[]> {
    const results = await db.select({
      booking: bookings,
      listing: listings
    })
    .from(bookings)
    .innerJoin(listings, eq(bookings.listingId, listings.id))
    .where(and(eq(bookings.userId, userId), eq(bookings.status, "confirmed")))
    .orderBy(desc(bookings.createdAt));

    return results.map(row => ({
      ...row.booking,
      listing: row.listing
    }));
  }

  async getBookingById(id: number, userId: string): Promise<BookingWithListing | undefined> {
    const results = await db.select({
      booking: bookings,
      listing: listings
    })
    .from(bookings)
    .innerJoin(listings, eq(bookings.listingId, listings.id))
    .where(and(eq(bookings.id, id), eq(bookings.userId, userId)));

    if (results.length === 0) return undefined;
    
    return {
      ...results[0].booking,
      listing: results[0].listing
    };
  }

  // The user's own live holds that overlap the window (e.g. they backed out of
  // Stripe Checkout and clicked Reserve again).
  async getActivePendingHoldsForUser(listingId: number, userId: string, startTime: Date, endTime: Date): Promise<Booking[]> {
    return await db
      .select()
      .from(bookings)
      .where(and(overlapsWindow(listingId, startTime, endTime), eq(bookings.userId, userId), isFreshPending));
  }

  // Holds the slot as "pending" while the driver pays. Throws
  // BookingConflictError if the window overlaps a confirmed booking or a live hold.
  async createPendingBooking(insertBooking: InsertBooking & { userId: string }): Promise<Booking> {
    return await db.transaction(async (tx) => {
      const listing = await lockListing(tx, insertBooking.listingId);
      if (!listing) throw new Error("Listing not found");

      const [{ taken }] = await tx
        .select({ taken: count() })
        .from(bookings)
        .where(and(overlapsWindow(listing.id, insertBooking.startTime, insertBooking.endTime), blocksSlot));
      if (taken >= listing.spaces) throw new BookingConflictError();

      const [booking] = await tx.insert(bookings).values({
        listingId: listing.id,
        userId: insertBooking.userId,
        startTime: insertBooking.startTime,
        endTime: insertBooking.endTime,
        status: "pending",
        totalPrice: listing.price + TRANSACTION_FEE_CENTS,
      }).returning();
      return booking;
    });
  }

  // Returns false if the hold was cancelled before the session could be attached.
  async attachStripeSession(bookingId: number, stripeSessionId: string): Promise<boolean> {
    const updated = await db
      .update(bookings)
      .set({ stripeSessionId })
      .where(and(eq(bookings.id, bookingId), eq(bookings.status, "pending"), isNull(bookings.stripeSessionId)))
      .returning({ id: bookings.id });
    return updated.length > 0;
  }

  async cancelPendingBooking(bookingId: number): Promise<void> {
    await db
      .update(bookings)
      .set({ status: "cancelled" })
      .where(and(eq(bookings.id, bookingId), eq(bookings.status, "pending")));
  }

  async cancelPendingBookingBySession(stripeSessionId: string): Promise<void> {
    await db
      .update(bookings)
      .set({ status: "cancelled" })
      .where(and(eq(bookings.stripeSessionId, stripeSessionId), eq(bookings.status, "pending")));
  }

  // Called only after Stripe reports the session as paid. Safe to call more
  // than once (verify page + webhook): a booking that's already confirmed is
  // returned unchanged. Returns "conflict" when the slot was taken by another
  // confirmed booking; the caller must refund.
  async confirmBookingForSession(input: ConfirmSessionInput): Promise<ConfirmSessionResult> {
    return await db.transaction(async (tx) => {
      const listing = await lockListing(tx, input.listingId);
      if (!listing) throw new Error("Listing not found");

      let [existing] = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.stripeSessionId, input.stripeSessionId))
        .for("update");

      // Fallback: the hold exists but attaching the session ID didn't happen.
      if (!existing && input.bookingId) {
        [existing] = await tx
          .select()
          .from(bookings)
          .where(and(
            eq(bookings.id, input.bookingId),
            eq(bookings.userId, input.userId),
            eq(bookings.listingId, input.listingId),
            isNull(bookings.stripeSessionId),
          ))
          .for("update");
      }

      if (existing?.status === "confirmed") {
        return { outcome: "confirmed", booking: existing };
      }
      // A paid session whose booking is cancelled already lost a conflict and
      // was refunded. Never revive it.
      if (existing?.status === "cancelled") {
        return { outcome: "conflict" };
      }

      // Paid drivers only lose to other *confirmed* bookings, not to
      // someone else's unpaid hold.
      const conflictConditions = [
        overlapsWindow(listing.id, input.startTime, input.endTime),
        eq(bookings.status, "confirmed"),
      ];
      if (existing) conflictConditions.push(ne(bookings.id, existing.id));
      const [{ taken }] = await tx
        .select({ taken: count() })
        .from(bookings)
        .where(and(...conflictConditions));

      if (taken >= listing.spaces) {
        if (existing) {
          await tx.update(bookings).set({ status: "cancelled" }).where(eq(bookings.id, existing.id));
        }
        return { outcome: "conflict" };
      }

      if (existing) {
        const [booking] = await tx
          .update(bookings)
          .set({ status: "confirmed", stripeSessionId: input.stripeSessionId })
          .where(eq(bookings.id, existing.id))
          .returning();
        return { outcome: "confirmed", booking };
      }

      // No hold on record (e.g. a session created before holds existed).
      const [booking] = await tx.insert(bookings).values({
        listingId: listing.id,
        userId: input.userId,
        startTime: input.startTime,
        endTime: input.endTime,
        status: "confirmed",
        totalPrice: listing.price + TRANSACTION_FEE_CENTS,
        stripeSessionId: input.stripeSessionId,
      }).returning();
      return { outcome: "confirmed", booking };
    });
  }

  async getUser(userId: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    return user;
  }

  async updateStripeAccount(userId: string, stripeAccountId: string, status: string): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({ stripeAccountId, stripeAccountStatus: status, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return user;
  }

  async updateStripeAccountStatus(userId: string, status: string): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({ stripeAccountStatus: status, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return user;
  }
}

export const storage = new DatabaseStorage();
