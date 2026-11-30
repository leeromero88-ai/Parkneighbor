// Turns an event's date and kind into the window in which drivers can park.
// Concerts: 8:00 AM to midnight. Games: 8:00 AM to 8:00 PM. All Eastern time,
// stored as UTC (so daylight saving is handled).

const TIME_ZONE = "America/New_York";

export type EventKind = "concert" | "game";

// Wall-clock time in Eastern -> the matching UTC Date.
function easternToUtc(year: number, month: number, day: number, hour: number, minute: number): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(new Date(guess));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const shown = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return new Date(guess - (shown - guess));
}

export function computeEventTimes(date: string, kind: EventKind, startTime?: string) {
  const [y, m, d] = date.split("-").map(Number);
  const windowStart = easternToUtc(y, m, d, 8, 0);
  const windowEnd = kind === "concert" ? easternToUtc(y, m, d + 1, 0, 0) : easternToUtc(y, m, d, 20, 0);
  let startsAt: Date | null = null;
  if (startTime) {
    const [hh, mm] = startTime.split(":").map(Number);
    startsAt = easternToUtc(y, m, d, hh, mm);
  }
  return { windowStart, windowEnd, startsAt };
}
