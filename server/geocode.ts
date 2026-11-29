// Turns a street address into coordinates using OpenStreetMap's Nominatim
// service (free, no API key). Best effort: any failure returns null and the
// listing simply has no map.
export async function geocodeAddress(address: string): Promise<{ latitude: string; longitude: string } | null> {
  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("q", address);
    url.searchParams.set("format", "json");
    url.searchParams.set("limit", "1");
    url.searchParams.set("countrycodes", "us");

    const res = await fetch(url, {
      // Nominatim's usage policy requires an identifying User-Agent.
      headers: { "User-Agent": "Parkneighbor/1.0 (portfolio project)" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;

    const results = (await res.json()) as Array<{ lat?: string; lon?: string }>;
    const first = results[0];
    if (!first?.lat || !first?.lon) return null;
    return { latitude: first.lat, longitude: first.lon };
  } catch {
    return null;
  }
}
