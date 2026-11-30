import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import type { AdminEvent, AdminEventInput } from "@shared/schema";

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.message || "Something went wrong");
  }
  return res.status === 204 ? null : res.json();
}

export function useAdminEvents(enabled: boolean) {
  return useQuery<AdminEvent[]>({
    queryKey: ["/api/admin/events"],
    queryFn: () => send("/api/admin/events", "GET"),
    enabled,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

// Events also feed Find Parking, so those caches are refreshed too.
function useRefresh() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["/api/admin/events"] });
    queryClient.invalidateQueries({ queryKey: ["/api/events"] });
    queryClient.invalidateQueries({ queryKey: ["/api/listings"] });
  };
}

export function useSaveEvent() {
  const refresh = useRefresh();
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({ id, input }: { id?: number; input: AdminEventInput }) =>
      id ? send(`/api/admin/events/${id}`, "PUT", input) : send("/api/admin/events", "POST", input),
    onSuccess: refresh,
    onError: (err: Error) => toast({ title: "Could not save event", description: err.message, variant: "destructive" }),
  });
}

export function useDeleteEvent() {
  const refresh = useRefresh();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (id: number) => send(`/api/admin/events/${id}`, "DELETE"),
    onSuccess: refresh,
    onError: (err: Error) => toast({ title: "Could not delete event", description: err.message, variant: "destructive" }),
  });
}
