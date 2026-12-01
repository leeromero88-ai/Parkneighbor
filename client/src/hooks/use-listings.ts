import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, buildUrl, type ListingInput } from "@shared/routes";
import { useToast } from "@/hooks/use-toast";
import { z } from "zod";
import type { Listing, ListingEvent, ListingWithSpots, StadiumEvent } from "@shared/schema";

export function useListings(search?: string, eventId?: number) {
  return useQuery({
    queryKey: [api.listings.list.path, search, eventId],
    queryFn: async () => {
      const url = new URL(api.listings.list.path, window.location.origin);
      if (search) {
        url.searchParams.set("search", search);
      }
      if (eventId) {
        url.searchParams.set("eventId", String(eventId));
      }
      
      const res = await fetch(url.toString(), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch listings");
      
      const data = await res.json();
      return api.listings.list.responses[200].parse(data);
    },
    // Spaces left change with every booking, so always re-check on mount.
    staleTime: 0,
    refetchOnMount: "always",
  });
}

export function useMyListings() {
  return useQuery<ListingWithSpots[]>({
    queryKey: ["/api/my-listings"],
    queryFn: async () => {
      const res = await fetch("/api/my-listings", { credentials: "include" });
      if (res.status === 401) return [];
      if (!res.ok) throw new Error("Failed to fetch your listings");
      return res.json();
    },
  });
}

export function useListing(id: number) {
  return useQuery({
    queryKey: [api.listings.get.path, id],
    queryFn: async () => {
      const url = buildUrl(api.listings.get.path, { id });
      const res = await fetch(url, { credentials: "include" });
      
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("Failed to fetch listing");
      
      const data = await res.json();
      return api.listings.get.responses[200].parse(data);
    },
    enabled: !!id,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

// All upcoming stadium events, soonest first (for the event filter).
export function useUpcomingEvents() {
  return useQuery<StadiumEvent[]>({
    queryKey: ["/api/events"],
    queryFn: async () => {
      const res = await fetch("/api/events", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch events");
      return res.json();
    },
    staleTime: 60_000,
  });
}

// Upcoming events inside a listing's dates, each with the spaces still free.
export function useListingEvents(listingId: number) {
  return useQuery<ListingEvent[]>({
    queryKey: ["/api/listings", listingId, "events"],
    queryFn: async () => {
      const res = await fetch(`/api/listings/${listingId}/events`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch events");
      return res.json();
    },
    enabled: !!listingId,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

export function useCreateListing() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (data: ListingInput) => {
      const validated = api.listings.create.input.parse(data);
      
      const res = await fetch(api.listings.create.path, {
        method: api.listings.create.method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validated),
        credentials: "include",
      });

      if (!res.ok) {
        if (res.status === 400) {
          const error = api.listings.create.responses[400].parse(await res.json());
          throw new Error(error.message);
        }
        if (res.status === 401) {
          throw new Error("You must be logged in to create a listing");
        }
        throw new Error("Failed to create listing");
      }

      return api.listings.create.responses[201].parse(await res.json());
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [api.listings.list.path] });
      queryClient.invalidateQueries({ queryKey: ["/api/my-listings"] });
      toast({
        title: "Success!",
        description: "Your parking spot has been listed.",
      });
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });
}

export function useDeleteListing() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/listings/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const json = await res.json();
        throw new Error(json.message || "Failed to delete listing");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [api.listings.list.path] });
      queryClient.invalidateQueries({ queryKey: ["/api/my-listings"] });
      toast({
        title: "Listing Removed",
        description: "Your parking spot has been unlisted.",
      });
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });
}


export function useRelistListing() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (input: { id: number; availableFrom: Date; availableTo: Date }) => {
      const res = await fetch(`/api/listings/${input.id}/dates`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          availableFrom: input.availableFrom.toISOString(),
          availableTo: input.availableTo.toISOString(),
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.message || "Failed to update dates");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [api.listings.list.path] });
      queryClient.invalidateQueries({ queryKey: ["/api/my-listings"] });
      toast({ title: "Listing updated", description: "Your spot is open for the new dates." });
    },
    onError: (error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });
}

export function useEditListing() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (input: { id: number; title: string; description: string; address: string; contactPhone: string; arrivalInstructions: string }) => {
      const { id, ...body } = input;
      const res = await fetch(`/api/listings/${id}/details`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.message || "Failed to save changes");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [api.listings.list.path] });
      queryClient.invalidateQueries({ queryKey: [api.listings.get.path] });
      queryClient.invalidateQueries({ queryKey: ["/api/my-listings"] });
      toast({ title: "Listing updated", description: "Your changes are live." });
    },
    onError: (error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });
}
