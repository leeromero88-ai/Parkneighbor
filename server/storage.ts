import { db } from "./db";
import { 
  listings, bookings, events, users,
  type Listing, type ListingWithSpots, type ListingEvent, type InsertListing, 
  type Booking, type InsertBooking, type StadiumEvent, 
  type BookingWithListing, type AdminEvent
} from "@shared/schema";
import type { User } from "@shared/models/auth";
import { eq, desc, and, or, lt, gt, gte, lte, ne, isNull, ilike, sql, count, getTableColumns, type SQL } from "drizzle-orm";

import { calculateFees } from "@shared/fees";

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

// Bookings that block a slot: confirmed ones and live checkout holds.
const BLOCKING_SQL = sql`(b.status = 'confirmed' or (b.status = 'pending' and b.created_at > now() - ${PENDING_HOLD_SQL}))`;

// Availability of a listing across its upcoming events, as SQL fields. With an
// eventId it looks at that one event only. Columns are written out with the
// table name on purpose: Drizzle drops the table prefix in single-table
// selects, and inside a subquery a bare "id" would then mean another table's id.
function availabilityFields(eventId?: number) {
  const cond = sql`e.window_start >= "listings"."available_from"
    and e.window_end <= "listings"."available_to"
    and e.window_end > now()
    ${eventId ? sql`and e.id = ${eventId}` : sql``}`;
  const freeAt = sql`greatest("listings"."spaces" - (
    select count(*) from bookings b
    where b.listing_id = "listings"."id"
      and b.start_time < e.window_end
      and b.end_time > e.window_start
      and ${BLOCKING_SQL}
  ), 0)`;
  return {
    spotsLeft: sql<number>`coalesce((select max(${freeAt}) from events e where ${cond}), 0)::int`,
    upcomingEvents: sql<number>`(select count(*) from events e where ${cond})::int`,
    nextEventName: sql<string | null>`(select e.name from events e where ${cond} order by e.window_start limit 1)`,
    nextEventStart: sql<string | null>`(select to_char(e.window_start at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') from events e where ${cond} order by e.window_start limit 1)`,
    nextEventSpotsLeft: sql<number | null>`(select ${freeAt}::int from events e where ${cond} order by e.window_start limit 1)`,
    hasEvent: sql<boolean>`exists (select 1 from events e where ${cond})`,
  };
}

// The host's phone and arrival instructions are private until a driver has
// paid, so public listing queries return them as null. Only the owner's own
// listings (includeContact) carry them.
function listingWithSpots(eventId?: number, includeContact = false) {
  const { hasEvent, ...fields } = availabilityFields(eventId);
  const hidden = includeContact ? {} : {
    contactPhone: sql<string | null>`null::text`,
    arrivalInstructions: sql<string | null>`null::text`,
  };
  return { select: { ...getTableColumns(listings), ...hidden, ...fields }, hasEvent };
}

// A driver only sees the host's contact on a confirmed booking.
function withContactIfPaid(booking: Booking, listing: Listing): Listing {
  return booking.status === "confirmed" ? listing : { ...listing, contactPhone: null, arrivalInstructions: null };
}

// Lock the listing row so concurrent bookings for the same listing serialize.
async function lockListing(tx: Tx, listingId: number): Promise<Listing | undefined> {
  const [listing] = await tx
    .select()
    .from(listings)
    .where(eq(listings.id, listingId))
    .for("update");
  return listing;
}

export type ListingDetailsUpdate = {
  title: string;
  description: string;
  address: string;
  latitude: string | null;
  longitude: string | null;
  contactPhone: string;
  arrivalInstructions: string | null;
};

// A confirmed booking on one of the host's listings. Shows the driver's first
// name only; the driver's email and other details stay private.
export type HostBooking = Booking & {
  listingTitle: string;
  event: StadiumEvent | null;
  driverFirstName: string | null;
};

export interface IStorage {
  // Listings
  getListings(filter?: { eventId?: number; search?: string }): Promise<ListingWithSpots[]>;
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
    details: ListingDetailsUpdate,
  ): Promise<Listing | undefined>;
  hasBookingsInWindow(listingId: number, startTime: Date, endTime: Date): Promise<boolean>;
  
  // Events
  getUpcomingEvents(): Promise<StadiumEvent[]>;
  getEvent(id: number): Promise<StadiumEvent | undefined>;
  getListingEvents(listingId: number): Promise<ListingEvent[]>;
  getAllEvents(): Promise<AdminEvent[]>;
  createEvent(event: typeof events.$inferInsert): Promise<StadiumEvent>;
  updateEvent(id: number, event: Partial<typeof events.$inferInsert>): Promise<StadiumEvent | undefined>;
  deleteEvent(id: number): Promise<boolean>;
  countEventBookings(id: number): Promise<number>;

  // Bookings
  getBookingsByUser(userId: string): Promise<BookingWithListing[]>;
  getBookingById(id: number, userId: string): Promise<BookingWithListing | undefined>;
  getActivePendingHoldsForUser(listingId: number, userId: string, startTime: Date, endTime: Date): Promise<Booking[]>;
  createPendingBooking(booking: InsertBooking & { userId: string }): Promise<Booking>;
  attachStripeSession(bookingId: number, stripeSessionId: string): Promise<boolean>;
  cancelPendingBooking(bookingId: number): Promise<void>;
  cancelPendingBookingBySession(stripeSessionId: string): Promise<void>;
  getBookingForCancel(id: number): Promise<{ booking: Booking; hostId: string } | undefined>;
  cancelConfirmedBooking(id: number): Promise<boolean>;
  getBookingsForHost(hostId: string): Promise<HostBooking[]>;
  confirmBookingForSession(input: ConfirmSessionInput): Promise<ConfirmSessionResult>;

  // Stripe Connect
  getUser(userId: string): Promise<User | undefined>;
  updateStripeAccount(userId: string, stripeAccountId: string, status: string): Promise<User | undefined>;
  updateStripeAccountStatus(userId: string, status: string): Promise<User | undefined>;
}

export class DatabaseStorage implements IStorage {
  async getListings(filter: { eventId?: number; search?: string } = {}): Promise<ListingWithSpots[]> {
    const { select, hasEvent } = listingWithSpots(filter.eventId);
    const search = filter.search?.trim();
    const conditions = [isNull(listings.archivedAt)];
    // Picking an event keeps only the listings that are open for it.
    if (filter.eventId) conditions.push(hasEvent);
    if (search) {
      const like = `%${search}%`;
      conditions.push(or(ilike(listings.title, like), ilike(listings.address, like), ilike(listings.description, like))!);
    }
    return await db.select(select).from(listings).where(and(...conditions)).orderBy(desc(listings.createdAt));
  }

  async getListing(id: number): Promise<ListingWithSpots | undefined> {
    const [listing] = await db.select(listingWithSpots().select).from(listings).where(eq(listings.id, id));
    return listing;
  }

  async getListingsByUser(userId: string): Promise<ListingWithSpots[]> {
    return await db.select(listingWithSpots(undefined, true).select).from(listings).where(and(eq(listings.userId, userId), isNull(listings.archivedAt))).orderBy(desc(listings.createdAt));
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
    details: ListingDetailsUpdate,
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

  // Every event, past and upcoming, with how many bookings point at it.
  async getAllEvents(): Promise<AdminEvent[]> {
    return await db
      .select({
        ...getTableColumns(events),
        bookingCount: sql<number>`(select count(*) from bookings b where b.event_id = "events"."id")::int`,
      })
      .from(events)
      .orderBy(events.windowStart);
  }

  async createEvent(event: typeof events.$inferInsert): Promise<StadiumEvent> {
    const [created] = await db.insert(events).values(event).returning();
    return created;
  }

  async updateEvent(id: number, event: Partial<typeof events.$inferInsert>): Promise<StadiumEvent | undefined> {
    const [updated] = await db.update(events).set(event).where(eq(events.id, id)).returning();
    return updated;
  }

  async deleteEvent(id: number): Promise<boolean> {
    const deleted = await db.delete(events).where(eq(events.id, id)).returning({ id: events.id });
    return deleted.length > 0;
  }

  async countEventBookings(id: number): Promise<number> {
    const [row] = await db.select({ n: count() }).from(bookings).where(eq(bookings.eventId, id));
    return Number(row?.n ?? 0);
  }

  async getEvent(id: number): Promise<StadiumEvent | undefined> {
    const [event] = await db.select().from(events).where(eq(events.id, id));
    return event;
  }

  // The upcoming events inside a listing's dates, each with the spaces still
  // free for that event.
  async getListingEvents(listingId: number): Promise<ListingEvent[]> {
    const [listing] = await db.select().from(listings).where(eq(listings.id, listingId));
    if (!listing) return [];
    const rows = await db
      .select({
        ...getTableColumns(events),
        taken: sql<number>`(
          select count(*) from bookings b
          where b.listing_id = ${listingId}
            and b.start_time < "events"."window_end"
            and b.end_time > "events"."window_start"
            and ${BLOCKING_SQL}
        )::int`,
      })
      .from(events)
      .where(and(
        gte(events.windowStart, listing.availableFrom),
        lte(events.windowEnd, listing.availableTo),
        gt(events.windowEnd, new Date()),
      ))
      .orderBy(events.windowStart);
    return rows.map(({ taken, ...event }) => ({ ...event, spotsLeft: Math.max(listing.spaces - taken, 0) }));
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
      listing: listings,
      event: events,
    })
    .from(bookings)
    .innerJoin(listings, eq(bookings.listingId, listings.id))
    .leftJoin(events, eq(bookings.eventId, events.id))
    .where(and(eq(bookings.userId, userId), eq(bookings.status, "confirmed")))
    .orderBy(desc(bookings.createdAt));

    return results.map(row => ({
      ...row.booking,
      listing: withContactIfPaid(row.booking, row.listing),
      event: row.event,
    }));
  }

  async getBookingById(id: number, userId: string): Promise<BookingWithListing | undefined> {
    const results = await db.select({
      booking: bookings,
      listing: listings,
      event: events,
    })
    .from(bookings)
    .innerJoin(listings, eq(bookings.listingId, listings.id))
    .leftJoin(events, eq(bookings.eventId, events.id))
    .where(and(eq(bookings.id, id), eq(bookings.userId, userId)));

    if (results.length === 0) return undefined;
    
    return {
      ...results[0].booking,
      listing: withContactIfPaid(results[0].booking, results[0].listing),
      event: results[0].event,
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
        eventId: insertBooking.eventId ?? null,
        startTime: insertBooking.startTime,
        endTime: insertBooking.endTime,
        status: "pending",
        totalPrice: calculateFees(listing.price).total,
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

  // A booking plus the owner of its listing, so the caller can check whether
  // the person cancelling is the driver or the host.
  async getBookingForCancel(id: number): Promise<{ booking: Booking; hostId: string } | undefined> {
    const rows = await db
      .select({ booking: bookings, hostId: listings.userId })
      .from(bookings)
      .innerJoin(listings, eq(bookings.listingId, listings.id))
      .where(eq(bookings.id, id));
    return rows[0];
  }

  // Moves a confirmed booking to "cancelled", which frees its slot. Returns
  // false if it was not confirmed (already cancelled by a concurrent request).
  async cancelConfirmedBooking(id: number): Promise<boolean> {
    const updated = await db
      .update(bookings)
      .set({ status: "cancelled" })
      .where(and(eq(bookings.id, id), eq(bookings.status, "confirmed")))
      .returning({ id: bookings.id });
    return updated.length > 0;
  }

  // Confirmed bookings on this host's listings that haven't ended yet.
  async getBookingsForHost(hostId: string): Promise<HostBooking[]> {
    const rows = await db
      .select({
        booking: bookings,
        listingTitle: listings.title,
        event: events,
        driverFirstName: users.firstName,
      })
      .from(bookings)
      .innerJoin(listings, eq(bookings.listingId, listings.id))
      .innerJoin(users, eq(bookings.userId, users.id))
      .leftJoin(events, eq(bookings.eventId, events.id))
      .where(and(
        eq(listings.userId, hostId),
        eq(bookings.status, "confirmed"),
        gt(bookings.endTime, sql`now()`),
      ))
      .orderBy(bookings.startTime);
    return rows.map(r => ({
      ...r.booking,
      listingTitle: r.listingTitle,
      event: r.event,
      driverFirstName: r.driverFirstName,
    }));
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
        totalPrice: calculateFees(listing.price).total,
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
