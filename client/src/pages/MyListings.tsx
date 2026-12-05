import { useMyListings, useDeleteListing, useRelistListing, useEditListing } from "@/hooks/use-listings";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, MapPin, PlusCircle, Trash2, DollarSign, Calendar, Pencil, AlertTriangle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Link, useLocation } from "wouter";
import { format, startOfDay, endOfDay } from "date-fns";
import { useState } from "react";
import { isValidPhone } from "@shared/schema";
import { HostBookings } from "@/components/HostBookings";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export default function MyListings() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { data: listings, isLoading } = useMyListings();
  const deleteMutation = useDeleteListing();
  const [, setLocation] = useLocation();
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const relistMutation = useRelistListing();
  const [editFrom, setEditFrom] = useState("");
  const [editTo, setEditTo] = useState("");
  const [original, setOriginal] = useState({ from: "", to: "" });
  const [editPhone, setEditPhone] = useState("");
  const [editArrival, setEditArrival] = useState("");
  const editMutation = useEditListing();
  const [editId, setEditId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editAddress, setEditAddress] = useState("");

  if (authLoading || isLoading) {
    return (
      <div className="h-screen flex items-center justify-center">
        <Loader2 className="animate-spin h-8 w-8 text-primary" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-muted/20 py-12">
        <div className="container max-w-lg px-4 text-center">
          <h1 className="text-2xl font-bold mb-4">My Listings</h1>
          <p className="text-muted-foreground mb-6">Please log in to manage your listings.</p>
          <Button onClick={() => window.location.href = "/api/login"} data-testid="button-login-listings">
            Log In
          </Button>
        </div>
      </div>
    );
  }

  const handleDelete = () => {
    if (deleteId !== null) {
      deleteMutation.mutate(deleteId, {
        onSuccess: () => setDeleteId(null),
      });
    }
  };

  const openEdit = (listing: {
    id: number; title: string; description: string; address: string;
    availableFrom: string | Date; availableTo: string | Date;
    contactPhone?: string | null; arrivalInstructions?: string | null;
  }) => {
    const from = format(new Date(listing.availableFrom), "yyyy-MM-dd");
    const to = format(new Date(listing.availableTo), "yyyy-MM-dd");
    setEditTitle(listing.title);
    setEditDescription(listing.description);
    setEditAddress(listing.address);
    setEditPhone(listing.contactPhone ?? "");
    setEditArrival(listing.arrivalInstructions ?? "");
    setEditFrom(from);
    setEditTo(to);
    setOriginal({ from, to });
    setEditId(listing.id);
  };

  const phoneOk = isValidPhone(editPhone.trim());
  const datesOk = !!editFrom && !!editTo && editTo >= editFrom;

  const handleEdit = async () => {
    if (editId === null || !phoneOk || !datesOk) return;
    try {
      await editMutation.mutateAsync({
        id: editId,
        title: editTitle,
        description: editDescription,
        address: editAddress,
        contactPhone: editPhone,
        arrivalInstructions: editArrival,
      });
      // Dates are only sent when they changed, so a small edit never fails
      // because of the date rules.
      if (editFrom !== original.from || editTo !== original.to) {
        // <input type="date"> gives "yyyy-MM-dd"; parse as a local date.
        await relistMutation.mutateAsync({
          id: editId,
          availableFrom: startOfDay(new Date(`${editFrom}T00:00:00`)),
          availableTo: endOfDay(new Date(`${editTo}T00:00:00`)),
        });
      }
      setEditId(null);
    } catch {
      // The mutations already show the error; keep the dialog open.
    }
  };

  return (
    <div className="min-h-screen bg-muted/20 py-12 page-transition">
      <div className="container max-w-4xl px-4">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-3xl font-display font-bold" data-testid="text-my-listings-title">My Listings</h1>
            <p className="text-muted-foreground mt-1">Manage your parking spots</p>
          </div>
          <Link href="/create-listing">
            <Button className="shadow-lg shadow-primary/20" data-testid="button-new-listing">
              <PlusCircle className="mr-2 h-4 w-4" /> New Listing
            </Button>
          </Link>
        </div>

        <HostBookings />

        {!listings || listings.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="p-12 text-center">
              <MapPin className="h-12 w-12 text-muted-foreground/40 mx-auto mb-4" />
              <h3 className="text-lg font-semibold mb-2">No listings yet</h3>
              <p className="text-muted-foreground mb-6">Start earning by listing your parking spot near Hard Rock Stadium.</p>
              <Link href="/create-listing">
                <Button data-testid="button-create-first-listing">
                  <PlusCircle className="mr-2 h-4 w-4" /> Create Your First Listing
                </Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4">
            {listings.map((listing) => {
              const bgImage = listing.imageUrl || "https://images.unsplash.com/photo-1506521781263-d8422e82f27a?w=400&auto=format&fit=crop&q=60";
              return (
                <Card key={listing.id} className="overflow-hidden hover:shadow-lg transition-shadow" data-testid={`card-listing-${listing.id}`}>
                  <div className="flex flex-col sm:flex-row">
                    <div className="sm:w-48 h-40 sm:h-auto shrink-0">
                      <img
                        src={bgImage}
                        alt={listing.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <CardContent className="flex-1 p-4 sm:p-6 flex flex-col justify-between">
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="font-bold text-lg" data-testid={`text-listing-title-${listing.id}`}>{listing.title}</h3>
                          <Badge variant="secondary" className="shrink-0">
                            <DollarSign className="h-3 w-3 mr-0.5" />
                            {(listing.price / 100).toFixed(2)}
                          </Badge>
                        </div>
                        <div className="flex items-center text-sm text-muted-foreground mt-1">
                          <MapPin className="h-3.5 w-3.5 mr-1" />
                          {listing.address}
                        </div>
                        <div className="flex items-center text-xs text-muted-foreground mt-2">
                          <Calendar className="h-3 w-3 mr-1" />
                          {format(new Date(listing.availableFrom), "MMM d")} - {format(new Date(listing.availableTo), "MMM d, yyyy")}
                        </div>
                        {listing.upcomingEvents === 0 && (
                          <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400 mt-2" data-testid={`text-no-events-${listing.id}`}>
                            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                            No stadium events fall within your dates, so drivers can't book yet. Use Edit to change your dates.
                          </p>
                        )}
                        {!listing.contactPhone && (
                          <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400 mt-2" data-testid={`text-no-phone-${listing.id}`}>
                            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                            Add a phone number with Edit so paid drivers can reach you.
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-4">
                        <Link href={`/listing/${listing.id}`}>
                          <Button variant="outline" size="sm" data-testid={`button-view-listing-${listing.id}`}>
                            View
                          </Button>
                        </Link>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openEdit(listing)}
                          data-testid={`button-edit-listing-${listing.id}`}
                        >
                          <Pencil className="h-3.5 w-3.5 mr-1" /> Edit
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-destructive hover:text-destructive hover:bg-destructive/10"
                          onClick={() => setDeleteId(listing.id)}
                          data-testid={`button-delete-listing-${listing.id}`}
                        >
                          <Trash2 className="h-3.5 w-3.5 mr-1" /> Remove
                        </Button>
                      </div>
                    </CardContent>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <Dialog open={editId !== null} onOpenChange={(open) => !open && setEditId(null)}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit listing</DialogTitle>
            <DialogDescription>
              Update your details, contact and available dates. Photo and price stay the same.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="edit-title">Title</Label>
              <Input id="edit-title" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} data-testid="input-edit-title" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-address">Address</Label>
              <Input id="edit-address" value={editAddress} onChange={(e) => setEditAddress(e.target.value)} data-testid="input-edit-address" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-description">Description</Label>
              <Textarea id="edit-description" className="min-h-[100px]" value={editDescription} onChange={(e) => setEditDescription(e.target.value)} data-testid="input-edit-description" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-phone">Your phone number</Label>
              <Input id="edit-phone" type="tel" aria-invalid={!phoneOk} className={!phoneOk ? "border-destructive focus-visible:ring-destructive" : undefined} placeholder="(305) 555-0123" value={editPhone} onChange={(e) => setEditPhone(e.target.value)} data-testid="input-edit-phone" />
              <p className="text-xs text-muted-foreground">Shared only with drivers who have paid for your spot.</p>
              {!phoneOk && (
                <p className="text-xs text-destructive" data-testid="text-phone-required">
                  {editPhone.trim() === "" ? "Required: add a phone number to save." : "Enter a valid phone number (10 to 15 digits)."}
                </p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-arrival">Arrival instructions (optional)</Label>
              <Textarea id="edit-arrival" className="min-h-[70px]" value={editArrival} onChange={(e) => setEditArrival(e.target.value)} data-testid="input-edit-arrival" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="edit-from">Available from</Label>
                <Input id="edit-from" type="date" value={editFrom} onChange={(e) => setEditFrom(e.target.value)} data-testid="input-edit-from" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-to">Available to</Label>
                <Input id="edit-to" type="date" value={editTo} min={editFrom} onChange={(e) => setEditTo(e.target.value)} data-testid="input-edit-to" />
              </div>
            </div>
            {!datesOk && (
              <p className="text-xs text-destructive -mt-2" data-testid="text-dates-invalid">
                Pick dates where "Available to" is on or after "Available from".
              </p>
            )}
            <p className="text-xs text-muted-foreground -mt-2">
              Drivers can book only stadium events that fall completely inside these dates.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditId(null)}>Cancel</Button>
            <Button
              onClick={handleEdit}
              disabled={
                editMutation.isPending || relistMutation.isPending ||
                !editTitle.trim() || !editAddress.trim() || !editDescription.trim() || !phoneOk || !datesOk
              }
              data-testid="button-save-edit"
            >
              {editMutation.isPending || relistMutation.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...</> : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteId !== null} onOpenChange={(open) => !open && setDeleteId(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remove Listing</DialogTitle>
            <DialogDescription>
              Are you sure you want to remove this parking spot? It will no longer appear on the site. Past bookings are kept.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteId(null)} data-testid="button-cancel-delete">
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleteMutation.isPending}
              data-testid="button-confirm-delete"
            >
              {deleteMutation.isPending ? (
                <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Removing...</>
              ) : (
                "Remove Listing"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}