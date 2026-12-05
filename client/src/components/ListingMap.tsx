import { useEffect, useState } from "react";
import { MapContainer, TileLayer, CircleMarker, Polyline, Tooltip, useMap } from "react-leaflet";
import type { LatLngBoundsExpression, LatLngTuple } from "leaflet";
import { Button } from "@/components/ui/button";
import { Footprints, Bike, Navigation } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { STADIUM, STADIUM_GATES, CLOSEST_GATE, closestGate, findGate } from "@/lib/stadiumGates";
import "leaflet/dist/leaflet.css";

type Route = {
  points: LatLngTuple[];
  meters: number;
  seconds: number;
  isEstimate: boolean;
};

// Straight-line distance in meters (haversine), used if the routing service is down.
function straightLineMeters(a: LatLngTuple, b: LatLngTuple) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

type Mode = "walk" | "bike";

// Public OpenStreetMap routing servers, one per travel mode.
const ROUTING_URL: Record<Mode, string> = {
  walk: "https://routing.openstreetmap.de/routed-foot/route/v1/foot",
  bike: "https://routing.openstreetmap.de/routed-bike/route/v1/driving",
};
// Meters per second, used only if the routing service is unavailable.
const FALLBACK_SPEED: Record<Mode, number> = { walk: 1.35, bike: 4.2 };

async function fetchRoute(mode: Mode, from: LatLngTuple, to: LatLngTuple): Promise<Route> {
  try {
    const url = `${ROUTING_URL[mode]}/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("route failed");
    const json = await res.json();
    const route = json.routes?.[0];
    if (!route) throw new Error("no route");
    return {
      points: route.geometry.coordinates.map(([lng, lat]: [number, number]) => [lat, lng] as LatLngTuple),
      meters: route.distance,
      seconds: route.duration,
      isEstimate: false,
    };
  } catch {
    const meters = straightLineMeters(from, to);
    return { points: [from, to], meters, seconds: meters / FALLBACK_SPEED[mode], isEstimate: true };
  }
}

function FitBounds({ bounds }: { bounds: LatLngBoundsExpression }) {
  const map = useMap();
  useEffect(() => {
    map.fitBounds(bounds, { padding: [40, 40] });
  }, [map, bounds]);
  return null;
}


export function ListingMap({
  latitude,
  longitude,
  title,
}: {
  latitude: string;
  longitude: string;
  title: string;
}) {
  const spot: LatLngTuple = [parseFloat(latitude), parseFloat(longitude)];
  const [routes, setRoutes] = useState<Partial<Record<Mode, Route>>>({});
  const [mode, setMode] = useState<Mode>("walk");
  const [gateId, setGateId] = useState<string>(CLOSEST_GATE);
  const validSpot = !Number.isNaN(spot[0]) && !Number.isNaN(spot[1]);
  // Default: the gate closest to the spot; the driver can pick another one.
  const gate = gateId === CLOSEST_GATE ? (validSpot ? closestGate(spot) : undefined) : findGate(gateId);
  const target: LatLngTuple = gate ? gate.point : STADIUM;

  useEffect(() => {
    let cancelled = false;
    setRoutes({});
    (["walk", "bike"] as Mode[]).forEach((m) => {
      fetchRoute(m, spot, target).then((r) => {
        if (!cancelled) setRoutes((prev) => ({ ...prev, [m]: r }));
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latitude, longitude, gate?.id]);

  if (Number.isNaN(spot[0]) || Number.isNaN(spot[1])) return null;

  const route = routes[mode];
  const minutesFor = (m: Mode) => (routes[m] ? Math.max(1, Math.round(routes[m]!.seconds / 60)) : null);
  const bounds: LatLngBoundsExpression = route ? route.points : [spot, target];
  const miles = route ? route.meters / 1609.34 : 0;
  const minutes = minutesFor(mode);
  const destination = gate
    ? `${gate.point[0]},${gate.point[1]}`
    : encodeURIComponent("Hard Rock Stadium, Miami Gardens, FL");
  const directionsUrl =
    `https://www.google.com/maps/dir/?api=1&origin=${spot[0]},${spot[1]}` +
    `&destination=${destination}` +
    `&travelmode=${mode === "walk" ? "walking" : "bicycling"}`;

  return (
    <div className="space-y-3" data-testid="listing-map">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xl font-bold font-display">Getting to the stadium</h3>
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant={mode === "walk" ? "default" : "outline"}
            onClick={() => setMode("walk")}
            data-testid="button-mode-walk"
          >
            <Footprints className="mr-1.5 h-4 w-4" /> Walk{minutesFor("walk") ? ` · ${minutesFor("walk")} min` : ""}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === "bike" ? "default" : "outline"}
            onClick={() => setMode("bike")}
            data-testid="button-mode-bike"
          >
            <Bike className="mr-1.5 h-4 w-4" /> Bike
            {minutesFor("bike") ? ` · ${minutesFor("bike")} min` : ""}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">Walk to:</span>
        <Select value={gateId} onValueChange={setGateId}>
          <SelectTrigger className="w-56" data-testid="select-stadium-gate">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={CLOSEST_GATE}>Closest gate{gateId === CLOSEST_GATE && gate ? ` (${gate.name})` : ""}</SelectItem>
            {STADIUM_GATES.map((g) => (
              <SelectItem key={g.id} value={g.id} data-testid={`option-gate-${g.id}`}>
                {g.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {route && (
        <p className="text-sm text-muted-foreground" data-testid="text-route-summary">
          {route.isEstimate ? "About " : ""}
          {minutes} min {mode === "walk" ? "walk" : "by bike"} · {miles.toFixed(1)} mi
        </p>
      )}

      <div className="h-72 rounded-2xl overflow-hidden border shadow-sm relative z-0">
        <MapContainer center={spot} zoom={15} scrollWheelZoom={false} className="h-full w-full">
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          {route && (
            <Polyline
              positions={route.points}
              pathOptions={{ color: mode === "walk" ? "#2563eb" : "#16a34a", weight: 5, dashArray: route.isEstimate ? "8 8" : undefined }}
            />
          )}
          <CircleMarker center={spot} radius={10} pathOptions={{ color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1 }}>
            <Tooltip direction="top" offset={[0, -8]} permanent>{title}</Tooltip>
          </CircleMarker>
          <CircleMarker center={STADIUM} radius={10} pathOptions={{ color: "#fff", weight: 3, fillColor: "#dc2626", fillOpacity: 1 }}>
            <Tooltip direction="top" offset={[0, -8]} permanent>Hard Rock Stadium</Tooltip>
          </CircleMarker>
          {gate && (
            <CircleMarker center={gate.point} radius={7} pathOptions={{ color: "#fff", weight: 3, fillColor: "#f59e0b", fillOpacity: 1 }}>
              <Tooltip direction="bottom" offset={[0, 8]} permanent>{gate.name}</Tooltip>
            </CircleMarker>
          )}
          <FitBounds bounds={bounds} />
        </MapContainer>
      </div>

      <Button asChild variant="outline" size="sm">
        <a href={directionsUrl} target="_blank" rel="noopener noreferrer" data-testid="link-directions">
          <Navigation className="mr-2 h-4 w-4" /> Open directions in Google Maps
        </a>
      </Button>
    </div>
  );
}
