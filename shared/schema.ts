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
  // Set when a host removes a listing that has bookings: it is hidden from the
  // site but kept so booking and payment history stays intact.
  archivedAt: timestamp("archived_at"),
});

export const bookings = pgTable("bookings", {
  id: serial("id").primaryKey(),
  listingId: integer("listing_id").notNull().references(() => listings.id),
  userId: varchar("user_id").notNull().references(() => users.id), // Driver
  startTime: timestamp("start_time").notNull(),
  endTime: timestamp("end_time").notNull(),
  // "pending" = slot held while the driver is in Stripe Checkout; only a paid
  // Stripe session can move a booking to "confirmed".
  status: text("status", { enum: ["pending", "confirmed", "cancelled"] }).default("pending").notNull(),
  totalPrice: integer("total_price").notNull(),
  stripeSessionId: text("stripe_session_id"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  // One booking per Stripe Checkout session (NULLs are allowed and not compared).
  uniqueIndex("bookings_stripe_session_id_unique").on(table.stripeSessionId),
]);

// === BASE SCHEMAS ===

export const insertListingSchema = createInsertSchema(listings).omit({ 
  id: true, 
  userId: true, 
  createdAt: true,
  archivedAt: true,
}).extend({
    price: z.coerce.number().min(1, "Price must be at least 1 cent"),
    availableFrom: z.coerce.date(),
    availableTo: z.coerce.date(),
});

export const insertBookingSchema = createInsertSchema(bookings).omit({
  id: true,
  userId: true,
  createdAt: true,
  status: true, // Status is managed by backend
  totalPrice: true, // Price calculated by backend
  stripeSessionId: true, // Set by backend from Stripe Checkout
}).extend({
    startTime: z.coerce.date(),
    endTime: z.coerce.date(),
});

// Input for POST /api/checkout
export const checkoutRequestSchema = z.object({
  listingId: z.coerce.number().int().positive(),
  startTime: z.coerce.date(),
  endTime: z.coerce.date(),
});
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;

// === EXPLICIT API CONTRACT TYPES ===

export type Listing = typeof listings.$inferSelect;
export type InsertListing = z.infer<typeof insertListingSchema>;
export type CreateListingRequest = InsertListing;

export type Booking = typeof bookings.$inferSelect;
export type InsertBooking = z.infer<typeof insertBookingSchema>;
export type CreateBookingRequest = InsertBooking;

// Extended types for frontend display
export type BookingWithListing = Booking & { listing: Listing };
export type ListingWithHost = Listing & { host: typeof users.$inferSelect };
