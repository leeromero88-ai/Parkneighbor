// Single source of truth for the cancellation policy. Used by the server (to
// decide) and the client (to explain before the user confirms).
//
// - Driver: full refund (spot price + service fee) if they cancel at least
//   CANCEL_REFUND_CUTOFF_HOURS before the booking starts. After that they can
//   still cancel, but there is no refund.
// - Host: can cancel any booking that hasn't ended, and the driver is always
//   refunded in full.
export const CANCEL_REFUND_CUTOFF_HOURS = 24;

export type CancelledBy = "driver" | "host";

export type CancellationDecision =
  | { allowed: false; message: string }
  | { allowed: true; refund: boolean };

export function decideCancellation(
  booking: { status: string; startTime: Date | string; endTime: Date | string },
  by: CancelledBy,
  now: Date = new Date(),
): CancellationDecision {
  if (booking.status !== "confirmed") {
    return { allowed: false, message: "Only confirmed bookings can be cancelled" };
  }
  if (new Date(booking.endTime) <= now) {
    return { allowed: false, message: "This booking has already ended" };
  }
  if (by === "host") {
    return { allowed: true, refund: true };
  }
  const hoursLeft = (new Date(booking.startTime).getTime() - now.getTime()) / 3_600_000;
  return { allowed: true, refund: hoursLeft >= CANCEL_REFUND_CUTOFF_HOURS };
}
