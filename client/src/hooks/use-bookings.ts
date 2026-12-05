import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/routes";
import { useToast } from "@/hooks/use-toast";
import type { BookingWithListing } from "@shared/schema";

// Fetch user's bookings
export function useBookings() {
  return useQuery({
    queryKey: [api.bookings.list.path],
    queryFn: async () => {
      const res = await fetch(api.bookings.list.path, { credentials: "include" });
      
      if (res.status === 401) return null; // Not logged in
      if (!res.ok) throw new Error("Failed to fetch bookings");
      
      const data = await res.json();
      return api.bookings.list.responses[200].parse(data);
    },
  });
}

// Create checkout session for payment
export function useCheckout() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: { listingId: number; eventId: number }) => {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        credentials: 'include',
      });

      if (!res.ok) {
        if (res.status === 401) throw new Error('Please log in to book a spot');
        const json = await res.json().catch(() => ({}));
        throw new Error(json.message || 'Failed to create checkout');
      }

      return res.json();
    },
    onSuccess: (data) => {
      if (data.url) {
        window.location.href = data.url;
      }
    },
    onError: (error) => {
      // The spot may have just filled up: refresh the spaces-left display.
      queryClient.invalidateQueries({ queryKey: [api.listings.list.path] });
      queryClient.invalidateQueries({ queryKey: [api.listings.get.path] });
      queryClient.invalidateQueries({ queryKey: ["/api/listings"] });
      toast({
        title: 'Checkout Failed',
        description: error.message,
        variant: 'destructive',
      });
    },
  });
}

// Verify checkout session and create booking
export function useVerifyCheckout(sessionId: string | null) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useQuery({
    queryKey: ['/api/checkout/verify', sessionId],
    queryFn: async () => {
      if (!sessionId) return null;

      const res = await fetch(`/api/checkout/verify?session_id=${sessionId}`, {
        credentials: 'include',
      });

      if (!res.ok) {
        throw new Error('Failed to verify payment');
      }

      const data = await res.json();
      
      if (data.success) {
        queryClient.invalidateQueries({ queryKey: [api.bookings.list.path] });
      }

      return data;
    },
    enabled: !!sessionId,
  });
}

// Fetch a single booking by ID
export function useBooking(id: number | null) {
  return useQuery<BookingWithListing | null>({
    queryKey: ['/api/bookings', id],
    queryFn: async () => {
      if (!id) return null;
      const res = await fetch(`/api/bookings/${id}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch booking");
      return res.json();
    },
    enabled: !!id,
  });
}

export class NoRefundConfirmationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoRefundConfirmationError";
  }
}

// Cancel a booking (driver or host). A driver inside the no-refund window gets
// NoRefundConfirmationError first; call again with confirmNoRefund: true.
export function useCancelBooking() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, confirmNoRefund = false }: { id: number; confirmNoRefund?: boolean }) => {
      const res = await fetch(`/api/bookings/${id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmNoRefund }),
        credentials: "include",
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 409 && json.code === "NO_REFUND_CONFIRMATION_REQUIRED") {
        throw new NoRefundConfirmationError(json.message);
      }
      if (!res.ok) throw new Error(json.message || "Failed to cancel booking");
      return json as { cancelled: boolean; refunded: boolean };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: [api.bookings.list.path] });
      queryClient.invalidateQueries({ queryKey: ["/api/host/bookings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/listings"] });
      toast({
        title: "Booking cancelled",
        description: data.refunded
          ? "The full amount, including the service fee, is being refunded to the card."
          : "This booking was cancelled without a refund.",
      });
    },
    onError: (error) => {
      // The confirmation prompt is handled by the caller, not shown as an error.
      if (error instanceof NoRefundConfirmationError) return;
      toast({ title: "Couldn't cancel", description: error.message, variant: "destructive" });
    },
  });
}

// Bookings on the logged-in host's listings.
export function useHostBookings() {
  return useQuery<HostBookingItem[]>({
    queryKey: ["/api/host/bookings"],
    queryFn: async () => {
      const res = await fetch("/api/host/bookings", { credentials: "include" });
      if (res.status === 401) return [];
      if (!res.ok) throw new Error("Failed to fetch bookings on your listings");
      return res.json();
    },
  });
}

export type HostBookingItem = {
  id: number;
  listingId: number;
  listingTitle: string;
  startTime: string;
  endTime: string;
  driverFirstName: string | null;
  event: { name: string } | null;
};
