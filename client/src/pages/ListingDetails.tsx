import { useRoute, Link } from "wouter";
import { useListing, useListingEvents } from "@/hooks/use-listings";
import { useCheckout } from "@/hooks/use-bookings";
import { useAuth } from "@/hooks/use-auth";
import { Loader2, MapPin, Check, Shield, User, Info, Bike } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card, CardContent } from "@/components/ui/card";
import { format } from "date-fns";
import { ListingMap } from "@/components/ListingMap";
import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

export default function ListingDetails() {
  const [, params] = useRoute("/listing/:id");
  const id = parseInt(params?.id || "0");
  const { data: listing, isLoading, error } = useListing(id);
  const { isAuthenticated } = useAuth();
  
  if (isLoading) return <div className="h-screen flex items-center justify-center"><Loader2 className="animate-spin h-8 w-8 text-primary" /></div>;
  if (error || !listing) return <div className="h-screen flex items-center justify-center text-destructive">Listing not found</div>;

  const bgImage = listing.imageUrl || "https://images.unsplash.com/photo-1506521781263-d8422e82f27a?w=1200&auto=format&fit=crop&q=80";

  return (
    <div className="min-h-screen bg-background pb-20 page-transition">
      {/* Hero Image */}
      <div className="relative h-[40vh] md:h-[50vh] w-full overflow-hidden">
        <div 
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: `url(${bgImage})` }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-background to-transparent" />
      </div>

      <div className="container -mt-32 relative z-10 px-4">
        <div className="grid lg:grid-cols-3 gap-8">
          
          {/* Main Content */}
          <div className="lg:col-span-2 space-y-8">
            <div>
              <h1 className="text-3xl md:text-5xl font-display font-bold text-foreground mb-4 shadow-lg">{listing.title}</h1>
              <div className="flex items-center text-lg text-muted-foreground bg-background/80 backdrop-blur w-fit px-3 py-1 rounded-full border">
                <MapPin className="h-5 w-5 mr-2 text-primary" />
                {listing.address}
              </div>
            </div>

            <Card className="rounded-2xl border-none shadow-lg">
              <CardContent className="p-8">
                <h3 className="text-xl font-bold mb-4 font-display">About this spot</h3>
                <p className="text-muted-foreground leading-relaxed text-lg">
                  {listing.description}
                </p>
                
                {listing.offersTransport && (
                  <div className="mt-8 flex items-start gap-3 p-4 rounded-xl border border-primary/20 bg-primary/5" data-testid="section-transport">
                    <Bike className="h-6 w-6 text-primary shrink-0" />
                    <div>
                      <h4 className="font-semibold">Pedicab rides to the stadium</h4>
                      <p className="text-sm text-muted-foreground">
                        Seats up to {listing.transportSeats} people
                        {listing.transportPrice ? ` · $${(listing.transportPrice / 100).toFixed(2)} per ride` : ""}
                      </p>
                      {listing.offersParking && (
                        <p className="text-xs text-muted-foreground mt-1">
                          You can add the ride to the stadium when you reserve; the ride back is arranged with the host. The host provides the pedicab and is responsible for its permits and insurance.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="flex items-start gap-3 p-4 rounded-xl bg-muted/30">
                    <Shield className="h-6 w-6 text-accent shrink-0" />
                    <div>
                      <h4 className="font-semibold">Secure Location</h4>
                      <p className="text-sm text-muted-foreground">Monitored residential area</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 p-4 rounded-xl bg-muted/30">
                    <Check className="h-6 w-6 text-primary shrink-0" />
                    <div>
                      <h4 className="font-semibold">Instant Booking</h4>
                      <p className="text-sm text-muted-foreground">Guaranteed reservation instantly</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {listing.latitude && listing.longitude && (
              <ListingMap
                latitude={listing.latitude}
                longitude={listing.longitude}
                title={listing.title}
                transport={listing.offersTransport ? { seats: listing.transportSeats, priceCents: listing.transportPrice } : null}
              />
            )}

            <div className="flex items-center gap-4">
              <Avatar className="h-12 w-12 ring-2 ring-background shadow-md">
                <AvatarFallback><User /></AvatarFallback>
              </Avatar>
              <div>
                <p className="text-sm text-muted-foreground">Hosted by</p>
                <p className="font-bold">Verified Neighbor</p>
              </div>
            </div>
          </div>

          {/* Booking Sidebar */}
          <div className="lg:col-span-1">
            <div className="sticky top-24">
              <Card className="rounded-2xl shadow-xl border-primary/10 overflow-hidden">
                <div className="bg-primary/5 p-6 border-b border-primary/10">
                  <div className="flex items-baseline justify-between">
                    <span className="text-3xl font-bold text-primary font-display">
                      ${(listing.price / 100).toFixed(2)}
                    </span>
                    <span className="text-muted-foreground font-medium">{listing.offersParking ? "per game" : "per ride"}</span>
                  </div>
                </div>
                
                <CardContent className="p-6 space-y-6">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">Available from</span>
                      <span className="font-medium">{format(new Date(listing.availableFrom), "MMM d, h:mm a")}</span>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">Until</span>
                      <span className="font-medium">{format(new Date(listing.availableTo), "h:mm a")}</span>
                    </div>
                    {listing.offersParking && listing.spaces > 1 && (
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">Spaces per event</span>
                        <span className="font-medium" data-testid="text-spaces">{listing.spaces}</span>
                      </div>
                    )}
                    <div className="h-px bg-border my-4" />
                    <div className="flex items-center justify-between font-bold text-lg">
                      <span>Price</span>
                      <span>${(listing.price / 100).toFixed(2)}</span>
                    </div>
                  </div>

                  {!listing.offersParking ? (
                    <p className="text-sm text-center text-muted-foreground" data-testid="text-transport-only">
                      This host offers transport only. Booking rides is coming soon.
                    </p>
                  ) : listing.upcomingEvents === 0 ? (
                    <Button className="w-full text-lg h-12" disabled data-testid="button-no-events">
                      No events yet
                    </Button>
                  ) : listing.spotsLeft === 0 ? (
                    <Button className="w-full text-lg h-12" disabled data-testid="button-sold-out">
                      Sold out
                    </Button>
                  ) : isAuthenticated ? (
                    <BookingDialog listing={listing} />
                  ) : (
                    <Button 
                      className="w-full text-lg h-12" 
                      onClick={() => window.location.href = "/api/login"}
                    >
                      Login to Book
                    </Button>
                  )}
                  
                  {listing.offersParking && (
                    <p className="text-xs text-center text-muted-foreground">
                      You won't be charged until you confirm.
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}

function BookingDialog({ listing }: { listing: any }) {
  // Redirects to Stripe Checkout. The booking is confirmed only after payment.
  const { mutate, isPending } = useCheckout();
  const { data: events, isLoading } = useListingEvents(listing.id);
  const [open, setOpen] = useState(false);
  const [eventId, setEventId] = useState<number | null>(null);
  const [pedicab, setPedicab] = useState(false);
  const hasPedicab = !!(listing.offersTransport && listing.transportPrice);

  const selected = events?.find((e) => e.id === eventId);

  const handleBook = () => {
    if (!selected) return;
    mutate({ listingId: listing.id, eventId: selected.id, pedicab: hasPedicab && pedicab });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button 
          className="w-full text-lg h-12 shadow-lg shadow-primary/20 bg-gradient-to-r from-primary to-primary/90"
          data-testid="button-reserve-spot"
        >
          Reserve Spot
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Choose your event</DialogTitle>
          <DialogDescription>
            You are booking <strong>{listing.title}</strong> near Hard Rock Stadium.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2" data-testid="list-events">
          {isLoading && <Loader2 className="h-5 w-5 animate-spin mx-auto" />}
          {!isLoading && events?.length === 0 && (
            <p className="text-sm text-muted-foreground text-center">No upcoming events for this spot yet.</p>
          )}
          {events?.map((event) => {
            const full = event.spotsLeft === 0;
            const active = event.id === eventId;
            return (
              <button
                key={event.id}
                type="button"
                disabled={full}
                onClick={() => setEventId(event.id)}
                className={`w-full text-left rounded-lg border p-3 transition-colors ${
                  active ? "border-primary bg-primary/5" : "hover:bg-muted/50"
                } ${full ? "opacity-50 cursor-not-allowed" : ""}`}
                data-testid={`button-event-${event.id}`}
              >
                <div className="font-medium">{event.name}</div>
                <div className="flex justify-between text-sm text-muted-foreground">
                  <span>{format(new Date(event.windowStart), "EEE, MMM d")}</span>
                  <span>{full ? "Sold out" : `${event.spotsLeft} of ${listing.spaces} left`}</span>
                </div>
              </button>
            );
          })}
        </div>

        {selected && (
          <div className="py-4 space-y-3 bg-muted/20 p-4 rounded-lg">
            <div className="flex justify-between items-center">
              <span className="text-sm text-muted-foreground">Parking window</span>
              <span className="font-medium">
                {format(new Date(selected.windowStart), "h:mm a")} - {format(new Date(selected.windowEnd), "h:mm a")}
              </span>
            </div>
            <div className="flex justify-between items-center border-t pt-3">
              <span className="font-bold">Price</span>
              <span className="font-bold text-xl text-primary" data-testid="text-booking-total">
                ${((listing.price + (hasPedicab && pedicab ? listing.transportPrice : 0)) / 100).toFixed(2)}
              </span>
            </div>
          </div>
        )}

        {selected && hasPedicab && (
          <label
            className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${pedicab ? "border-primary bg-primary/5" : "hover:bg-muted/50"}`}
            data-testid="label-add-pedicab"
          >
            <input
              type="checkbox"
              className="mt-1 h-4 w-4"
              checked={pedicab}
              onChange={(e) => setPedicab(e.target.checked)}
              data-testid="checkbox-add-pedicab"
            />
            <div className="text-sm">
              <div className="flex items-center gap-2 font-medium">
                <Bike className="h-4 w-4" /> Add a pedicab ride, ${(listing.transportPrice / 100).toFixed(2)}
              </div>
              <p className="text-muted-foreground">
                One ride from the spot to the stadium, for up to {listing.transportSeats} people.
                The ride back is not included: arrange it with the host.
                The pedicab is provided by the host, not by ParkNeighbor. The host is responsible for the permits,
                insurance and rules that apply to it.
              </p>
            </div>
          </label>
        )}

        <div className="flex items-start gap-2 text-xs text-muted-foreground bg-muted/50 p-3 rounded-lg">
          <Info className="h-4 w-4 shrink-0 mt-0.5" />
          <p>
            By booking, you agree to our{" "}
            <Link href="/terms" className="underline hover:text-foreground">Terms of Service</Link>. 
            ParkNeighbor is not liable for any damages or losses.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} data-testid="button-cancel-booking">Cancel</Button>
          <Button onClick={handleBook} disabled={isPending || !selected} data-testid="button-confirm-booking">
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Continue to Payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
