import { pgTable, text, serial, integer, boolean, timestamp, varchar, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { users } from "./models/auth"; // Import users table from auth module

// Export auth models so they are included in the schema
export * from "./models/auth";

// === TABLE DEFINITIONS ===

export const listings = pgTable("listings", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  description: text("description").notNull(),
  address: text("address").notNull(),
  price: integer("price").notNull(), // Price in cents
  imageUrl: text("image_url"),
  latitude: text("latitude"), // Store as text for simplicity, or use specific geo types if needed later
  longitude: text("longitude"),
  availableFrom: timestamp("available_from").notNull(),
  availableTo: timestamp("available_to").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  // Services the host offers. Existing listings are parking-only.
  offersParking: boolean("offers_parking").notNull().default(true),
  // Pedicab / multi-seat bike ride between the spot and the stadium.
  offersTransport: boolean("offers_transport").notNull().default(false),
  transportSeats: integer("transport_seats"),
  transportPrice: integer("transport_price"), // Price per ride in cents
  // How many cars the host can fit at once. A listing is sold out when this
  // many bookings overlap its window.
  spaces: integer("spaces").notNull().default(1),
  // How a driver with a confirmed booking reaches the host. Never sent to the
  // public: the server strips both fields from listings and unpaid bookings.
  contactPhone: text("contact_phone"),
  arrivalInstructions: text("arrival_instructions"),
  // Set when a host removes a listing that has bookings: it is hidden from the
  // site but kept so booking and payment history stays intact.
  archivedAt: timestamp("archived_at"),
});

// Stadium events drivers can book parking for. The window is the span a
// parking booking covers (arrive early, leave after), not the show itself.
export const events = pgTable("events", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  startsAt: timestamp("starts_at"), // Kickoff / showtime, when known
  windowStart: timestamp("window_start").notNull(),
  windowEnd: timestamp("window_end").notNull(),
});

export const bookings = pgTable("bookings", {
  id: serial("id").primaryKey(),
  listingId: integer("listing_id").notNull().references(() => listings.id),
  userId: varchar("user_id").notNull().references(() => users.id), // Driver
  // The stadium event this booking is for (null on bookings made before events).
  eventId: integer("event_id").references(() => events.id),
  startTime: timestamp("start_time").notNull(),
  endTime: timestamp("end_time").notNull(),
  // "pending" = slot held while the driver is in Stripe Checkout; only a paid
  // Stripe session can move a booking to "confirmed".
  status: text("status", { enum: ["pending", "confirmed", "cancelled"] }).default("pending").notNull(),
  totalPrice: integer("total_price").notNull(),
  // Price of the pedicab ride added to this booking, in cents (null = none).
  // Copied from the listing at booking time so later edits don't change it.
  pedicabPrice: integer("pedicab_price"),
  stripeSessionId: text("stripe_session_id"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  // One booking per Stripe Checkout session (NULLs are allowed and not compared).
  uniqueIndex("bookings_stripe_session_id_unique").on(table.stripeSessionId),
]);

// === BASE SCHEMAS ===

export function isValidPhone(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return /^[+()\d\s.-]+$/.test(value) && digits.length >= 10 && digits.length <= 15;
}

export const insertListingBaseSchema = createInsertSchema(listings).omit({ 
  id: true, 
  userId: true, 
  createdAt: true,
  archivedAt: true,
}).extend({
    price: z.coerce.number().min(1, "Price must be at least 1 cent"),
    availableFrom: z.coerce.date(),
    availableTo: z.coerce.date(),
    spaces: z.coerce.number().int().min(1, "At least 1 space").max(50, "Up to 50 spaces").default(1),
    contactPhone: z.string().trim().refine(isValidPhone, "Enter a valid phone number, for example (305) 555-0123"),
    arrivalInstructions: z.string().trim().max(500, "Keep arrival instructions under 500 characters").nullish(),
    offersParking: z.boolean().default(true),
    offersTransport: z.boolean().default(false),
    transportSeats: z.coerce.number().int().min(1, "Seats must be at least 1").max(20, "Seats can't be more than 20").nullish(),
    transportPrice: z.coerce.number().int().min(1, "Ride price must be at least 1 cent").nullish(),
});

// A listing must offer at least one service, and transport needs seats and a price.
export function refineListingServices(
  data: { offersParking?: boolean; offersTransport?: boolean; transportSeats?: number | null; transportPrice?: number | null },
  ctx: z.RefinementCtx,
) {
  if (!data.offersParking && !data.offersTransport) {
    ctx.addIssue({ code: "custom", path: ["offersParking"], message: "Choose at least one service: parking or transport" });
  }
  if (data.offersTransport) {
    if (!data.transportSeats) {
      ctx.addIssue({ code: "custom", path: ["transportSeats"], message: "Enter how many seats your vehicle has" });
    }
    if (!data.transportPrice) {
      ctx.addIssue({ code: "custom", path: ["transportPrice"], message: "Enter a price per ride" });
    }
  }
}

export const insertListingSchema = insertListingBaseSchema.superRefine(refineListingServices);

export const insertBookingSchema = createInsertSchema(bookings).omit({
  id: true,
  userId: true,
  createdAt: true,
  status: true, // Status is managed by backend
  totalPrice: true, // Price calculated by backend
  pedicabPrice: true, // Copied from the listing by backend
  stripeSessionId: true, // Set by backend from Stripe Checkout
}).extend({
    startTime: z.coerce.date(),
    endTime: z.coerce.date(),
});

// Input for POST /api/checkout
export const checkoutRequestSchema = z.object({
  listingId: z.coerce.number().int().positive(),
  eventId: z.coerce.number().int().positive(),
});
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;

// === EXPLICIT API CONTRACT TYPES ===

export type Listing = typeof listings.$inferSelect;
// Listing plus availability across its upcoming events: the most spaces free
// at any one event, and how many events fall inside the listing's dates.
export type ListingWithSpots = Listing & {
  spotsLeft: number;
  upcomingEvents: number;
  // The next event inside the listing's dates (or the one picked in the filter).
  nextEventName: string | null;
  nextEventStart: string | null; // ISO time
  nextEventSpotsLeft: number | null;
};
export type InsertListing = z.infer<typeof insertListingSchema>;
export type CreateListingRequest = InsertListing;

export type StadiumEvent = typeof events.$inferSelect;

// What the admin screen sends: the server works out the parking window.
export const adminEventInputSchema = z.object({
  name: z.string().trim().min(2, "Name is too short").max(120, "Name is too long"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
  kind: z.enum(["concert", "game"]),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM").optional().or(z.literal("")),
});
export type AdminEventInput = z.infer<typeof adminEventInputSchema>;
export type AdminEvent = StadiumEvent & { bookingCount: number };
// An event as one listing sees it: with the spaces still free for that event.
export type ListingEvent = StadiumEvent & { spotsLeft: number };
export type Booking = typeof bookings.$inferSelect;
export type InsertBooking = z.infer<typeof insertBookingSchema>;
export type CreateBookingRequest = InsertBooking;

// Extended types for frontend display
export type BookingWithListing = Booking & { listing: Listing; event: StadiumEvent | null };
export type ListingWithHost = Listing & { host: typeof users.$inferSelect };
