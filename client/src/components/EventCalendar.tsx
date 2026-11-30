import { useMemo, useState } from "react";
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { StadiumEvent } from "@shared/schema";

interface EventCalendarProps {
  events: StadiumEvent[];
  selectedEventId?: number;
  onSelect: (eventId: number) => void;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function EventCalendar({ events, selectedEventId, onSelect }: EventCalendarProps) {
  const sorted = useMemo(
    () =>
      [...events].sort(
        (a, b) => new Date(a.windowStart).getTime() - new Date(b.windowStart).getTime(),
      ),
    [events],
  );

  const [month, setMonth] = useState<Date>(() =>
    startOfMonth(sorted[0] ? new Date(sorted[0].windowStart) : new Date()),
  );

  const days = eachDayOfInterval({
    start: startOfWeek(startOfMonth(month)),
    end: endOfWeek(endOfMonth(month)),
  });

  const eventsOn = (day: Date) =>
    sorted.filter((e) => isSameDay(new Date(e.windowStart), day));

  const monthEvents = sorted.filter((e) => isSameMonth(new Date(e.windowStart), month));

  return (
    <div className="rounded-2xl border bg-background p-4 shadow-sm" data-testid="event-calendar">
      <div className="flex items-center justify-between mb-3">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setMonth(subMonths(month, 1))}
          aria-label="Previous month"
          data-testid="button-calendar-prev"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <h2 className="font-display font-bold" data-testid="text-calendar-month">
          {format(month, "MMMM yyyy")}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setMonth(addMonths(month, 1))}
          aria-label="Next month"
          data-testid="button-calendar-next"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      <div className="grid grid-cols-7 text-center text-xs text-muted-foreground mb-1">
        {WEEKDAYS.map((d) => (
          <div key={d} className="py-1">
            {d}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {days.map((day) => {
          const dayEvents = eventsOn(day);
          const inMonth = isSameMonth(day, month);
          const hasEvent = dayEvents.length > 0;
          const isSelected = dayEvents.some((e) => e.id === selectedEventId);
          const base = "h-11 rounded-lg text-sm flex flex-col items-center justify-center";
          if (!hasEvent) {
            return (
              <div
                key={day.toISOString()}
                className={`${base} ${inMonth ? "text-foreground" : "text-muted-foreground/40"}`}
              >
                {format(day, "d")}
              </div>
            );
          }
          return (
            <button
              key={day.toISOString()}
              type="button"
              onClick={() => onSelect(dayEvents[0].id)}
              title={dayEvents.map((e) => e.name).join(", ")}
              className={`${base} font-semibold transition-colors ${
                isSelected
                  ? "bg-primary text-primary-foreground"
                  : "bg-primary/10 text-primary hover:bg-primary/20"
              }`}
              data-testid={`calendar-day-${format(day, "yyyy-MM-dd")}`}
            >
              {format(day, "d")}
              <span
                className={`mt-0.5 h-1.5 w-1.5 rounded-full ${
                  isSelected ? "bg-primary-foreground" : "bg-primary"
                }`}
              />
            </button>
          );
        })}
      </div>

      <div className="mt-4 space-y-2">
        {monthEvents.length === 0 ? (
          <p className="text-sm text-muted-foreground">No events this month.</p>
        ) : (
          monthEvents.map((event) => (
            <button
              key={event.id}
              type="button"
              onClick={() => onSelect(event.id)}
              className={`w-full text-left rounded-xl border px-3 py-2 text-sm transition-colors ${
                event.id === selectedEventId
                  ? "border-primary bg-primary/5"
                  : "hover:bg-muted/50"
              }`}
              data-testid={`calendar-event-${event.id}`}
            >
              <span className="font-semibold">{format(new Date(event.windowStart), "EEE, MMM d")}</span>
              <span className="text-muted-foreground"> · {event.name}</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
