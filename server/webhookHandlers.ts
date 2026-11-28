import type Stripe from 'stripe';
import { getStripeSync, getUncachableStripeClient } from './stripeClient';
import { storage } from './storage';
import { confirmPaidCheckoutSession } from './bookingConfirmation';

export class WebhookHandlers {
  static async processWebhook(payload: Buffer, signature: string): Promise<void> {
    if (!Buffer.isBuffer(payload)) {
      throw new Error(
        'STRIPE WEBHOOK ERROR: Payload must be a Buffer. ' +
        'Received type: ' + typeof payload + '. ' +
        'This usually means express.json() parsed the body before reaching this handler. ' +
        'FIX: Ensure webhook route is registered BEFORE app.use(express.json()).'
      );
    }

    const sync = await getStripeSync();
    // Verifies the signature (throws if invalid) and syncs Stripe data.
    await sync.processWebhook(payload, signature);

    // The payload's signature is verified at this point.
    const event = JSON.parse(payload.toString('utf8')) as Stripe.Event;
    await WebhookHandlers.handleBookingEvent(event);
  }

  // Confirms bookings even if the driver never reaches /booking/success
  // (for example, they closed the tab after paying).
  private static async handleBookingEvent(event: Stripe.Event): Promise<void> {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const stripe = await getUncachableStripeClient();
        // Re-fetch rather than trusting the event body's payment status.
        const session = await stripe.checkout.sessions.retrieve(event.data.object.id);
        const result = await confirmPaidCheckoutSession(stripe, session);
        if (!result.success && result.conflict) {
          console.warn(`Booking conflict for checkout session ${session.id}; payment refunded`);
        }
        break;
      }
      case 'checkout.session.expired':
        // Release the slot as soon as Stripe gives up on the session.
        await storage.cancelPendingBookingBySession(event.data.object.id);
        break;
    }
  }
}
