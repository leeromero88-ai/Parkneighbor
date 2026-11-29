import Stripe from 'stripe';
import { getConfig } from './config';

let stripe: Stripe | undefined;

// Keys come from STRIPE_SECRET_KEY / STRIPE_PUBLISHABLE_KEY. Test-mode keys
// (sk_test_ / pk_test_) keep everything in Stripe's sandbox.
export function getStripe(): Stripe {
  if (!stripe) {
    stripe = new Stripe(getConfig().STRIPE_SECRET_KEY, {
      apiVersion: '2025-11-17.clover',
    });
  }
  return stripe;
}

export function getStripePublishableKey(): string {
  return getConfig().STRIPE_PUBLISHABLE_KEY;
}

// Verifies the Stripe-Signature header against STRIPE_WEBHOOK_SECRET.
// Throws if the payload wasn't signed by Stripe.
export function constructWebhookEvent(payload: Buffer, signature: string): Stripe.Event {
  return getStripe().webhooks.constructEvent(payload, signature, getConfig().STRIPE_WEBHOOK_SECRET);
}
