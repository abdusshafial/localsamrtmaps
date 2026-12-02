import localSnapshot from "./data/madhyapara-osm.json" with { type: "json" };

const searchRadius = 1500;
const roadRadius = 75;
const metersPerDegree = 111195;
const mapCache = new Map();
const endpoints = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter"
];
const paved = new Set(["paved", "asphalt", "concrete", "concrete:lanes", "concrete:plates", "paving_stones", "sett", "cobblestone", "unhewn_cobblestone", "chipseal", "bricks"]);
const unpaved = new Set(["unpaved", "compacted", "fine_gravel", "gravel", "pebblestone", "ground", "dirt", "earth", "mud", "sand", "grass", "clay", "laterite"]);

function pointOffset(origin, point) {
  const scale = Math.cos(origin.lat * Math.PI / 180) * metersPerDegree;
  const longitudeDelta = ((point.lon - origin.lon + 540) % 360) - 180;
  return [longitudeDelta * scale, (point.lat - origin.lat) * metersPerDegree];
}

function segmentDistance([ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const progress = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
  return Math.hypot(ax + progress * dx, ay + progress * dy);
}

export function findMapDetails(origin, elements) {
  const pharmacy = [];
  const toilets = [];
  let road = null;
  let roadDistance = Infinity;
  for (const item of elements) {
    const tags = item.tags ?? {};
    if (tags.amenity === "pharmacy" || tags.amenity === "toilets") {
      const point = item.center ?? item;
      if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon)) continue;
      const distance = Math.hypot(...pointOffset(origin, point));
      if (distance > searchRadius) continue;
      const target = tags.amenity === "pharmacy" ? pharmacy : toilets;
      target.push({
        lat: point.lat, lon: point.lon, distance: Math.round(distance),
        name: tags["name:bn"] ?? tags.name ?? "", access: tags.access ?? null
      });
    }
    if (!tags.highway || !Array.isArray(item.geometry)) continue;
    const positions = item.geometry.map((point) => point ? pointOffset(origin, point) : null);
    for (let i = 1; i < positions.length; i++) {
      if (!positions[i - 1] || !positions[i]) continue;
      const distance = segmentDistance(positions[i - 1], positions[i]);
      if (distance > roadRadius || distance >= roadDistance) continue;
      roadDistance = distance;
      const surface = tags.surface ?? null;
      road = {
        name: tags["name:bn"] ?? tags.name ?? "",
        distance: Math.round(distance), surface,
        type: paved.has(surface) ? "paved" : unpaved.has(surface) ? "unpaved" : "unknown"
      };
    }
  }
  const closest = (places) => places.sort((a, b) => a.distance - b.distance).slice(0, 5);
  return { pharmacy: closest(pharmacy), toilets: closest(toilets), road };
}

async function requestMapData(origin, fallback) {
  const point = origin.lat + "," + origin.lon;
  const query = '[out:json][timeout:6];nwr["amenity"~"^(pharmacy|toilets)$"]["access"!="private"](around:' +
    searchRadius + ',' + point + ');out center;way["highway"]["highway"!~"^(construction|proposed|abandoned|razed)$"](around:' +
    roadRadius + ',' + point + ');out geom;';
  for (const endpoint of fallback ? endpoints.slice(0, 1) : endpoints) {
    try {
      const response = await fetch(endpoint + "?" + new URLSearchParams({ data: query }), {
        headers: { Accept: "application/json" }, signal: AbortSignal.timeout(fallback ? 3800 : 6500)
      });
      if (!response.ok) continue;
      const data = await response.json();
      if (Array.isArray(data.elements) && !data.remark) return { ...findMapDetails(origin, data.elements), source: "live" };
    } catch {
      // Try the next OpenStreetMap mirror.
    }
  }
  return fallback;
}

function snapshotFallback(origin) {
  const { bounds, elements, snapshotDate } = localSnapshot;
  const latMargin = searchRadius / metersPerDegree;
  const lonMargin = latMargin / Math.cos(origin.lat * Math.PI / 180);
  if (origin.lat - latMargin < bounds.south || origin.lat + latMargin > bounds.north ||
      origin.lon - lonMargin < bounds.west || origin.lon + lonMargin > bounds.east) return null;
  return { ...findMapDetails(origin, elements), source: "snapshot", snapshotDate };
}

async function mapDetails(origin) {
  const key = origin.lat + "," + origin.lon;
  const prior = mapCache.get(key);
  if (prior && prior.expires > Date.now()) return prior.result;
  if (mapCache.size >= 64) mapCache.delete(mapCache.keys().next().value);
  const entry = { expires: Date.now() + 300000, result: requestMapData(origin, snapshotFallback(origin)) };
  mapCache.set(key, entry);
  const result = await entry.result;
  if (mapCache.get(key) === entry) {
    if (!result) mapCache.delete(key);
    else if (result.source === "snapshot") entry.expires = Date.now() + 60000;
  }
  return result;
}

async function recentOutage(origin, db) {
  const time = Date.now();
  const latDelta = 500 / metersPerDegree;
  const lonDelta = latDelta / Math.cos(origin.lat * Math.PI / 180);
  const nearby = await db.all(`SELECT latitude, longitude, radius, created_at AS createdAt
    FROM reports WHERE category = 'power' AND expires_at > ?
    AND latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?
    ORDER BY created_at DESC LIMIT 40`,
    time, origin.lat - latDelta, origin.lat + latDelta, origin.lon - lonDelta, origin.lon + lonDelta);
  const matching = nearby.find((entry) => Math.hypot(...pointOffset(origin, {
    lat: entry.latitude, lon: entry.longitude
  })) <= (entry.radius || 100));
  return matching ? { status: "reported", at: matching.createdAt } : { status: "unknown" };
}

const localPharmacy = {
  name: "Sarker Pharmacy", address: "ভাদুরীপাড়া, মধ্যপাড়া",
  url: "https://socialbangla.com/listing/sarker-pharmacy-ihqtn"
};

export async function lookupLocation(request, db) {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const params = new URL(request.url).searchParams;
  const lat = Number(params.get("lat"));
  const lon = Number(params.get("lon"));
  if (!params.get("lat")?.trim() || !params.get("lon")?.trim() || !Number.isFinite(lat) ||
      !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) {
    return Response.json({ error: "ম্যাপে সঠিক লোকেশন বেছে নিন।" }, { status: 400 });
  }

  const origin = { lat: Number(lat.toFixed(5)), lon: Number(lon.toFixed(5)) };
  const [map, power] = await Promise.all([
    mapDetails(origin),
    recentOutage(origin, db).catch(() => ({ status: "unknown" }))
  ]);
  const inMadhyapara = Math.hypot(...pointOffset(origin, { lat: 25.55009, lon: 89.06561 })) <= 1500;
  const directory = inMadhyapara && !map?.pharmacy.length ? [localPharmacy] : [];
  return Response.json({ map, power, directory, searchRadius, roadRadius }, { headers: { "Cache-Control": "no-store" } });
}
