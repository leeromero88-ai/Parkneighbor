import { useState } from "react";
import { format } from "date-fns";
import { Loader2, Pencil, Trash2, CalendarPlus } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useAdminEvents, useSaveEvent, useDeleteEvent } from "@/hooks/use-admin-events";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import type { AdminEvent } from "@shared/schema";

const TZ = "America/New_York";

// Show dates the way they're entered: in Eastern time, whatever the browser's zone is.
const easternDate = (d: Date | string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(d));
const easternTime = (d: Date | string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(d));

function kindOf(event: AdminEvent): "concert" | "game" {
  const hours = (new Date(event.windowEnd).getTime() - new Date(event.windowStart).getTime()) / 3600000;
  return hours > 14 ? "concert" : "game";
}

export default function AdminEvents() {
  const { user, isLoading: authLoading } = useAuth();
  const isAdmin = !!user?.isAdmin;
  const { data: events, isLoading } = useAdminEvents(isAdmin);
  const save = useSaveEvent();
  const remove = useDeleteEvent();
  const { toast } = useToast();

  const [editingId, setEditingId] = useState<number | undefined>(undefined);
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [kind, setKind] = useState<"concert" | "game">("game");
  const [startTime, setStartTime] = useState("");

  const reset = () => {
    setEditingId(undefined);
    setName("");
    setDate("");
    setKind("game");
    setStartTime("");
  };

  const startEdit = (event: AdminEvent) => {
    setEditingId(event.id);
    setName(event.name);
    setDate(easternDate(event.windowStart));
    setKind(kindOf(event));
    setStartTime(event.startsAt ? easternTime(event.startsAt) : "");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    save.mutate(
      { id: editingId, input: { name, date, kind, startTime } },
      {
        onSuccess: () => {
          toast({ title: editingId ? "Event updated" : "Event added" });
          reset();
        },
      },
    );
  };

  if (authLoading) {
    return (
      <div className="h-64 flex items-center justify-center">
        <Loader2 className="animate-spin h-8 w-8 text-primary" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="container py-20 text-center">
        <h1 className="text-2xl font-display font-bold">Not available</h1>
        <p className="text-muted-foreground mt-2">This page is only for ParkNeighbor admins.</p>
      </div>
    );
  }

  return (
    <div className="container max-w-3xl py-10 space-y-8">
      <div>
        <h1 className="text-3xl font-display font-bold" data-testid="text-admin-events-title">Stadium events</h1>
        <p className="text-muted-foreground">
          Concerts park from 8 AM to midnight and games from 8 AM to 8 PM, Eastern time.
        </p>
      </div>

      <Card>
        <CardContent className="pt-6">
          <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2 space-y-2">
              <Label htmlFor="event-name">Name</Label>
              <Input id="event-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Dolphins vs Jets" required data-testid="input-event-name" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="event-date">Date</Label>
              <Input id="event-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required data-testid="input-event-date" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="event-kind">Type</Label>
              <select
                id="event-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as "concert" | "game")}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                data-testid="select-event-kind"
              >
                <option value="game">Game</option>
                <option value="concert">Concert</option>
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="event-time">Start time (optional, Eastern)</Label>
              <Input id="event-time" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} data-testid="input-event-time" />
            </div>
            <div className="flex items-end gap-2">
              <Button type="submit" disabled={save.isPending} data-testid="button-save-event">
                {save.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CalendarPlus className="h-4 w-4 mr-2" />}
                {editingId ? "Save changes" : "Add event"}
              </Button>
              {editingId && (
                <Button type="button" variant="ghost" onClick={reset}>
                  Cancel
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="h-32 flex items-center justify-center">
          <Loader2 className="animate-spin h-6 w-6 text-primary" />
        </div>
      ) : (
        <div className="space-y-2">
          {events?.map((event) => {
            const past = new Date(event.windowEnd) < new Date();
            return (
              <div
                key={event.id}
                className={`flex items-center justify-between gap-3 rounded-xl border bg-background px-4 py-3 ${past ? "opacity-60" : ""}`}
                data-testid={`row-event-${event.id}`}
              >
                <div className="min-w-0">
                  <p className="font-semibold truncate">{event.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {format(new Date(event.windowStart), "EEE, MMM d, yyyy")} · {kindOf(event)}
                    {event.bookingCount > 0 ? ` · ${event.bookingCount} booking${event.bookingCount > 1 ? "s" : ""}` : ""}
                    {past ? " · finished" : ""}
                  </p>
                </div>
                <div className="flex gap-1 shrink-0">
                  <Button variant="ghost" size="icon" onClick={() => startEdit(event)} aria-label="Edit event" data-testid={`button-edit-event-${event.id}`}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={event.bookingCount > 0 || remove.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete "${event.name}"?`)) remove.mutate(event.id);
                    }}
                    aria-label="Delete event"
                    title={event.bookingCount > 0 ? "Has bookings" : "Delete"}
                    data-testid={`button-delete-event-${event.id}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
