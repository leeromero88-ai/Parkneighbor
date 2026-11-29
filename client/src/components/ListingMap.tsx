import { useEffect, useState } from "react";
import { MapContainer, TileLayer, CircleMarker, Polyline, Tooltip, useMap } from "react-leaflet";
import type { LatLngBoundsExpression, LatLngTuple } from "leaflet";
import { Button } from "@/components/ui/button";
import { Footprints, Navigation } from "lucide-react";
import "leaflet/dist/leaflet.css";

// Hard Rock Stadium, Miami Gardens, FL.
const STADIUM: LatLngTuple = [25.958, -80.2389];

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

async function fetchWalkingRoute(from: LatLngTuple, to: LatLngTuple): Promise<Route> {
  try {
    const url =
      `https://routing.openstreetmap.de/routed-foot/route/v1/foot/` +
      `${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson`;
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
    return { points: [from, to], meters, seconds: meters / 1.35, isEstimate: true }; // ~1.35 m/s walking
  }
}

function FitBounds({ bounds }: { bounds: LatLngBoundsExpression }) {
  const map = useMap();
  useEffect(() => {
    map.fitBounds(bounds, { padding: [40, 40] });
  }, [map, bounds]);
  return null;
}

export function ListingMap({ latitude, longitude, title }: { latitude: string; longitude: string; title: string }) {
  const spot: LatLngTuple = [parseFloat(latitude), parseFloat(longitude)];
  const [route, setRoute] = useState<Route | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchWalkingRoute(spot, STADIUM).then((r) => {
      if (!cancelled) setRoute(r);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latitude, longitude]);

  if (Number.isNaN(spot[0]) || Number.isNaN(spot[1])) return null;

  const bounds: LatLngBoundsExpression = route ? route.points : [spot, STADIUM];
  const miles = route ? route.meters / 1609.34 : 0;
  const minutes = route ? Math.max(1, Math.round(route.seconds / 60)) : 0;
  const directionsUrl =
    `https://www.google.com/maps/dir/?api=1&origin=${spot[0]},${spot[1]}` +
    `&destination=${STADIUM[0]},${STADIUM[1]}&travelmode=walking`;

  return (
    <div className="space-y-3" data-testid="listing-map">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xl font-bold font-display">Getting to the stadium</h3>
        {route && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="text-route-summary">
            <Footprints className="h-4 w-4" />
            {route.isEstimate ? "About " : ""}
            {minutes} min walk · {miles.toFixed(1)} mi
          </div>
        )}
      </div>

      <div className="h-72 rounded-2xl overflow-hidden border shadow-sm relative z-0">
        <MapContainer center={spot} zoom={15} scrollWheelZoom={false} className="h-full w-full">
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          {route && <Polyline positions={route.points} pathOptions={{ color: "#2563eb", weight: 5, dashArray: route.isEstimate ? "8 8" : undefined }} />}
          <CircleMarker center={spot} radius={10} pathOptions={{ color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1 }}>
            <Tooltip direction="top" offset={[0, -8]} permanent>{title}</Tooltip>
          </CircleMarker>
          <CircleMarker center={STADIUM} radius={10} pathOptions={{ color: "#fff", weight: 3, fillColor: "#dc2626", fillOpacity: 1 }}>
            <Tooltip direction="top" offset={[0, -8]} permanent>Hard Rock Stadium</Tooltip>
          </CircleMarker>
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
