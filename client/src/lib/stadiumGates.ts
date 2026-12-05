import type { LatLngTuple } from "leaflet";

// Hard Rock Stadium, Miami Gardens, FL (center of the building).
export const STADIUM: LatLngTuple = [25.958, -80.2389];

export type StadiumGate = {
  id: string;
  name: string;
  point: LatLngTuple;
};

// Offsets from the stadium center to the entrance ring, roughly 180 m out.
const DLAT = 0.0016;
const DLNG = 0.0018;
const at = (north: number, east: number): LatLngTuple => [
  STADIUM[0] + north * DLAT,
  STADIUM[1] + east * DLNG,
];

// The seven public entrances the stadium uses, by side of the building.
// These are APPROXIMATE points on a ring around the stadium, not surveyed
// gate coordinates. Check them against the map before relying on them.
export const STADIUM_GATES: StadiumGate[] = [
  { id: "northwest", name: "Northwest gate", point: at(1, -1) },
  { id: "northeast", name: "Northeast gate", point: at(1, 1) },
  { id: "west", name: "West gate", point: at(0, -1) },
  { id: "east", name: "East gate", point: at(0, 1) },
  { id: "southwest", name: "Southwest gate", point: at(-1, -1) },
  { id: "south", name: "South gate", point: at(-1, 0) },
  { id: "southeast", name: "Southeast gate", point: at(-1, 1) },
];

// Default choice: the gate closest to the spot (straight-line distance).
export const CLOSEST_GATE = "closest";

export function closestGate(from: LatLngTuple): StadiumGate {
  const d = (g: StadiumGate) => {
    const dLat = g.point[0] - from[0];
    const dLng = (g.point[1] - from[1]) * Math.cos((from[0] * Math.PI) / 180);
    return dLat * dLat + dLng * dLng;
  };
  return STADIUM_GATES.reduce((best, g) => (d(g) < d(best) ? g : best));
}

export function findGate(id: string): StadiumGate | undefined {
  return STADIUM_GATES.find((g) => g.id === id);
}
