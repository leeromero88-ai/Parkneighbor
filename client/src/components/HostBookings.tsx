import { useState } from "react";
import { format } from "date-fns";
import { CalendarClock } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useHostBookings, useCancelBooking, type HostBookingItem } from "@/hooks/use-bookings";

// Upcoming paid bookings on the host's listings. A host can cancel one; the
// driver is then always refunded in full.
export function HostBookings() {
  const { data: bookings } = useHostBookings();
  const cancel = useCancelBooking();
  const [target, setTarget] = useState<HostBookingItem | null>(null);

  if (!bookings || bookings.length === 0) return null;

  return (
    <div className="mb-8" data-testid="section-host-bookings">
      <h2 className="text-xl font-display font-bold mb-3">Upcoming bookings</h2>
      <div className="space-y-3">
        {bookings.map((b) => (
          <Card key={b.id}>
            <CardContent className="p-4 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="font-semibold truncate">{b.listingTitle}</p>
                <p className="text-sm text-muted-foreground flex items-center gap-1.5 mt-0.5">
                  <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                  {b.event ? `${b.event.name}, ` : ""}
                  {format(new Date(b.startTime), "MMM d, h:mm a")} - {format(new Date(b.endTime), "h:mm a")}
                  {b.driverFirstName ? ` · ${b.driverFirstName}` : ""}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 text-destructive hover:text-destructive"
                onClick={() => setTarget(b)}
                data-testid={`button-host-cancel-booking-${b.id}`}
              >
                Cancel
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      <AlertDialog open={target !== null} onOpenChange={(open) => { if (!open) setTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this booking?</AlertDialogTitle>
            <AlertDialogDescription>
              The driver will be refunded in full, including the service fee, and the payment to you for this
              booking is reversed. The spot becomes available to other drivers. Cancelling bookings often can
              hurt your reputation with drivers.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep booking</AlertDialogCancel>
            <AlertDialogAction
              disabled={cancel.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (!target) return;
                cancel.mutate({ id: target.id }, { onSettled: () => setTarget(null) });
              }}
              data-testid="button-host-confirm-cancel"
            >
              {cancel.isPending ? "Cancelling..." : "Cancel and refund driver"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
