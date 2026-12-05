import type Stripe from "stripe";
import type { Booking } from "@shared/schema";
import { storage } from "./storage";

export type ConfirmCheckoutResult =
  | { success: true; booking: Booking }
  | { success: false; message: string; conflict?: boolean };

export const CONFLICT_REFUND_MESSAGE =
  "Sorry, this spot was booked by someone else before your payment went through. " +
  "You have been refunded in full.";

/**
 * Confirms the booking for a Stripe Checkout session, but only once Stripe
 * reports it as paid. Used by both /api/checkout/verify and the Stripe webhook,
 * so it is idempotent. If the slot was lost to another confirmed booking, the
 * payment is refunded.
 *
 * `session` must come from the Stripe API (not a client) so payment_status
 * and metadata can be trusted.
 */
export async function confirmPaidCheckoutSession(
  stripe: Stripe,
  session: Stripe.Checkout.Session,
): Promise<ConfirmCheckoutResult> {
  if (session.payment_status !== "paid") {
    return { success: false, message: "Payment not completed" };
  }

  const metadata = session.metadata;
  if (!metadata?.listingId || !metadata.userId || !metadata.startTime || !metadata.endTime) {
    return { success: false, message: "Invalid session metadata" };
  }

  const bookingId = metadata.bookingId ? parseInt(metadata.bookingId, 10) : undefined;

  const result = await storage.confirmBookingForSession({
    stripeSessionId: session.id,
    bookingId: Number.isFinite(bookingId) ? bookingId : undefined,
    listingId: parseInt(metadata.listingId, 10),
    userId: metadata.userId,
    startTime: new Date(metadata.startTime),
    endTime: new Date(metadata.endTime),
  });

  if (result.outcome === "confirmed") {
    return { success: true, booking: result.booking };
  }

  await refundCheckoutSession(stripe, session);
  return { success: false, conflict: true, message: CONFLICT_REFUND_MESSAGE };
}

/**
 * Refunds a confirmed booking in full when it is cancelled: the driver gets
 * back everything they paid (spot price + service fee), the host's share is
 * pulled back, and our fee is returned. Safe to call twice for the same
 * booking: Stripe dedupes on the idempotency key.
 */
export async function refundCancelledBooking(stripe: Stripe, booking: Booking): Promise<void> {
  if (!booking.stripeSessionId) {
    throw new Error(`Cannot refund booking ${booking.id}: no Stripe session`);
  }
  const session = await stripe.checkout.sessions.retrieve(booking.stripeSessionId);
  await refundCheckoutSession(stripe, session, `booking-cancel-refund-${booking.id}`);
}

async function refundCheckoutSession(
  stripe: Stripe,
  session: Stripe.Checkout.Session,
  idempotencyKey: string = `booking-conflict-refund-${session.id}`,
): Promise<void> {
  const paymentIntentId =
    typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (!paymentIntentId) {
    throw new Error(`Cannot refund checkout session ${session.id}: no payment intent`);
  }

  try {
    await stripe.refunds.create(
      {
        payment_intent: paymentIntentId,
        // Destination charge: pull the host's share back and return our fee.
        reverse_transfer: true,
        refund_application_fee: true,
      },
      // The verify page and the webhook may both get here. Stripe dedupes on this key.
      { idempotencyKey },
    );
  } catch (err: any) {
    // After the idempotency key expires (24h), a late webhook retry would hit this.
    if (err?.code === "charge_already_refunded") return;
    throw err;
  }
}
