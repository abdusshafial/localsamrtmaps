import localSnapshot from "./data/madhyapara-osm.json" with { type: "json" };
import { normalizePoint, parsePoint } from "./public/locations.js";

const searchRadius = 1500;
const roadRadius = 75;
const metersPerDegree = 111195;
const mapCache = new Map();
const weatherCache = new Map();
const weatherMaxAge = 60 * 60 * 1000;
const endpoints = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter"
];
const retiredRoads = new Set(["construction", "proposed", "abandoned", "razed"]);
const restrictedAccess = new Set(["private", "no"]);
const paved = new Set(["paved", "asphalt", "concrete", "concrete:lanes", "concrete:plates", "paving_stones", "sett", "cobblestone", "unhewn_cobblestone", "chipseal", "bricks"]);
const unpaved = new Set(["unpaved", "compacted", "fine_gravel", "gravel", "pebblestone", "ground", "dirt", "earth", "mud", "sand", "grass", "clay", "laterite"]);

const longitudeDelta = (from, to) => ((to - from + 540) % 360) - 180;
const metersPerLongitudeDegree = (latitude) => Math.cos(latitude * Math.PI / 180) * metersPerDegree;

function isMapPoint(point) {
  return Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90 &&
    Number.isFinite(point?.lon) && Math.abs(point.lon) <= 180;
}

function pointOffset(origin, point) {
  return [longitudeDelta(origin.lon, point.lon) * metersPerLongitudeDegree(origin.lat),
    (point.lat - origin.lat) * metersPerDegree];
}

function segmentProjection([ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const progress = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
  return { distance: Math.hypot(ax + progress * dx, ay + progress * dy), progress };
}

export function findMapDetails(origin, elements) {
  const places = { pharmacy: [], toilets: [], ev: [], atm: [], damage: [] };
  let road = null;
  let roadDistance = Infinity;
  const identifiedPlaces = new Map();
  const damagedRoads = new Map();
  for (const item of elements) {
    if (!item || typeof item !== "object") continue;
    const identity = item.type && Number.isSafeInteger(item.id) ? item.type + "/" + item.id : null;
    const tags = item.tags ?? {};
    const name = [tags["name:bn"], tags.name].find((value) => typeof value === "string" && value.trim())?.trim() ?? "";
    const amenity = tags.amenity === "charging_station" ? "ev" : tags.amenity;
    const keys = tags.atm === "yes" && amenity !== "atm" ? [amenity, "atm"] : [amenity];
    const point = isMapPoint(item.center) ? item.center : item;
    if (!restrictedAccess.has(tags.access) && isMapPoint(point)) {
      const distance = Math.hypot(...pointOffset(origin, point));
      for (const key of keys) {
        if (distance > searchRadius || !key || !Object.hasOwn(places, key)) continue;
        const placeID = identity && identity + "/" + key;
        const place = {
          lat: point.lat, lon: point.lon, distance,
          name, access: tags.access ?? null,
          open24: typeof tags.opening_hours === "string" && tags.opening_hours.trim() === "24/7"
        };
        const prior = identifiedPlaces.get(placeID);
        if (prior) {
          if (distance < prior.distance) Object.assign(prior, place);
          continue;
        }
        if (placeID !== null) identifiedPlaces.set(placeID, place);
        places[key].push(place);
      }
    }
    if (!tags.highway || tags.area === "yes" || retiredRoads.has(tags.highway) ||
        restrictedAccess.has(tags.access) || !Array.isArray(item.geometry)) continue;
    const positions = item.geometry.map((point) =>
      isMapPoint(point) ? pointOffset(origin, point) : null
    );
    let closestSegment = null;
    let closestDistance = Infinity;
    const scale = metersPerLongitudeDegree(origin.lat);
    const worldWidth = 360 * scale;
    for (let i = 1; i < positions.length; i++) {
      if (!positions[i - 1] || !positions[i]) continue;
      const from = item.geometry[i - 1];
      const to = item.geometry[i];
      const lonDelta = longitudeDelta(from.lon, to.lon);
      if (lonDelta === 0 && from.lat === to.lat) continue;
      const [ax, ay] = positions[i - 1];
      const bx = ax + lonDelta * scale;
      // Keep the segment continuous, then use the world copy nearest the lookup.
      const shift = Math.round((ax + bx) / (2 * worldWidth)) * worldWidth;
      const { distance, progress } = segmentProjection([ax - shift, ay], [bx - shift, positions[i][1]]);
      if (distance < closestDistance) {
        closestDistance = distance;
        closestSegment = {
          lat: from.lat + progress * (to.lat - from.lat),
          lon: ((from.lon + progress * lonDelta + 540) % 360) - 180
        };
      }
      if (distance > roadRadius || distance >= roadDistance) continue;
      roadDistance = distance;
      const surface = tags.surface ?? null;
      road = {
        name,
        distance: Math.round(distance), surface,
        type: paved.has(surface) ? "paved" : unpaved.has(surface) ? "unpaved" : "unknown"
      };
    }
    if (closestSegment && closestDistance <= searchRadius && tags.smoothness === "impassable") {
      const key = identity ?? Symbol();
      const previous = damagedRoads.get(key);
      if (!previous || closestDistance < previous.distance) {
        damagedRoads.set(key, { ...closestSegment, name,
          distance: closestDistance, obstacle: tags.bridge && tags.bridge !== "no" ? "bridge" : "road" });
      }
    }
  }
  places.damage = [...damagedRoads.values()];
  return { ...Object.fromEntries(Object.entries(places).map(([key, entries]) => [
    key, entries.sort((a, b) => a.distance - b.distance).slice(0, 5)
      .map((entry) => ({ ...entry, distance: Math.round(entry.distance) }))
  ])), road };
}

async function requestMapData(origin, fallback, retry) {
  const point = origin.lat + "," + origin.lon;
  const nearby = "(around:" + searchRadius + "," + point + ")";
  const close = "(around:" + roadRadius + "," + point + ")";
  const query = '[out:json][timeout:6];(nwr["amenity"~"^(pharmacy|toilets|charging_station|atm)$"]["access"!="private"]' + nearby +
    ';nwr["atm"="yes"]["access"!="private"]' + nearby + ';);out center;(way["highway"]["highway"!~"^(construction|proposed|abandoned|razed)$"]' +
    close + ';way["highway"]["smoothness"="impassable"]' + nearby + ';);out geom;';
  let partialElements = [];
  for (const endpoint of fallback && !retry ? endpoints.slice(0, 1) : endpoints) {
    try {
      const response = await fetch(endpoint + "?" + new URLSearchParams({ data: query }), {
        headers: { Accept: "application/json" }, signal: AbortSignal.timeout(fallback ? 3800 : 6500)
      });
      if (!response.ok) continue;
      const data = await response.json();
      if (Array.isArray(data.elements) && !data.remark) return { ...findMapDetails(origin, data.elements), source: "live" };
      if (!fallback && Array.isArray(data.elements)) partialElements = partialElements.concat(data.elements);
    } catch {
      // Try the next OpenStreetMap mirror.
    }
  }
  if (fallback) return fallback;
  if (!partialElements.length) return null;
  const details = findMapDetails(origin, partialElements);
  return details.road || Object.values(details).some((entries) => Array.isArray(entries) && entries.length)
    ? { ...details, source: "partial" }
    : null;
}

function snapshotFallback(origin) {
  const { bounds, elements, snapshotDate } = localSnapshot;
  const latMargin = searchRadius / metersPerDegree;
  const lonMargin = latMargin / Math.cos(origin.lat * Math.PI / 180);
  if (origin.lat - latMargin < bounds.south || origin.lat + latMargin > bounds.north ||
      origin.lon - lonMargin < bounds.west || origin.lon + lonMargin > bounds.east) return null;
  return { ...findMapDetails(origin, elements), source: "snapshot", snapshotDate };
}

async function mapDetails(origin, retry) {
  const key = origin.lat + "," + origin.lon;
  const prior = mapCache.get(key);
  if (prior && prior.expires > Date.now()) {
    if (!retry || prior.source === "live") return prior.result;
    if (!prior.source) {
      if (prior.retry) return prior.result;
      const result = await prior.result;
      return result?.source === "live" ? result : mapDetails(origin, true);
    }
  }
  mapCache.delete(key);
  if (mapCache.size >= 64) mapCache.delete(mapCache.keys().next().value);
  const entry = {
    expires: Date.now() + 300000, retry, result: requestMapData(origin, snapshotFallback(origin), retry)
  };
  mapCache.set(key, entry);
  const result = await entry.result;
  if (mapCache.get(key) === entry) {
    if (!result) {
      mapCache.delete(key);
    } else {
      entry.source = result.source;
      if (result.source === "snapshot") entry.expires = Date.now() + 60000;
      else if (result.source === "partial") entry.expires = Date.now() + 15000;
    }
  }
  return result;
}

const reportTypes = ["power", "flood", "network"];
const nodeTypes = { pharmacy: "pharmacy", toilet: "toilets", ev: "ev", atm: "atm", road: "damage" };

async function nearbyReports(origin, db, liveOnly, sourcesReady) {
  const latDelta = searchRadius / metersPerDegree;
  const lonDelta = latDelta / Math.cos(origin.lat * Math.PI / 180);
  const west = origin.lon - lonDelta;
  const east = origin.lon + lonDelta;
  const wraps = west <= -180 || east >= 180;
  const longitudeFilter = wraps ? "(longitude >= ? OR longitude <= ?)" : "longitude BETWEEN ? AND ?";
  const bounds = [origin.lat - latDelta, origin.lat + latDelta,
    west <= -180 ? west + 360 : west, east >= 180 ? east - 360 : east];
  const withinBounds = "latitude BETWEEN ? AND ? AND " + longitudeFilter;
  const offsets = `MIN(ABS(longitude - ?), 360 - ABS(longitude - ?)) * ? AS x,
      (latitude - ?) * ? AS y`;
  const originValues = [origin.lon, origin.lon, metersPerLongitudeDegree(origin.lat), origin.lat, metersPerDegree];
  const alertsQuery = `WITH candidates AS (
    SELECT id, category, place, note, created_at, expires_at, ${offsets},
      CASE WHEN radius = 0 THEN 100 ELSE radius END AS reach
    FROM reports WHERE expires_at > ? AND category IN (?, ?, ?) AND ${withinBounds}
  ), ranked AS (
    SELECT category, place, note, created_at, expires_at,
      ROW_NUMBER() OVER (PARTITION BY category ORDER BY created_at DESC, id DESC) AS rank
    FROM candidates WHERE x * x + y * y <= reach * reach
  )
  SELECT category, place, note, created_at AS createdAt, expires_at AS expiresAt FROM ranked WHERE rank = 1`;
  const placeTypes = Object.keys(nodeTypes);
  const placesQuery = `WITH candidates AS (
    SELECT id, category, latitude, longitude, place, note, created_at, ${offsets}
    FROM reports WHERE expires_at IS NULL AND category IN (${placeTypes.map(() => "?").join(", ")}) AND ${withinBounds}
  ), ranked AS (
    SELECT category, latitude, longitude, place, note, x * x + y * y AS distance_squared,
      ROW_NUMBER() OVER (PARTITION BY category ORDER BY x * x + y * y, created_at DESC, id DESC) AS rank
    FROM candidates WHERE x * x + y * y <= ?
  )
  SELECT category, latitude, longitude, place, note, distance_squared
  FROM ranked ORDER BY rank, distance_squared, category LIMIT 200`;
  const query = async (sql, ...values) => db.all(sql, ...values);
  const [alertRows, placeRows] = await Promise.allSettled([
    sourcesReady.then(() => query(alertsQuery, ...originValues, Date.now(), ...reportTypes, ...bounds)),
    liveOnly ? [] : query(placesQuery, ...originValues, ...placeTypes, ...bounds, searchRadius ** 2)
  ]);
  const alerts = alertRows.status === "fulfilled" ? { power: null, flood: null, network: null } : null;
  const now = Date.now();
  for (const { category, createdAt, expiresAt, place, note } of alertRows.value ?? []) {
    if (expiresAt > now) alerts[category] = { at: createdAt, expiresAt, place, note };
  }
  const nodes = placeRows.status === "fulfilled" ? { pharmacy: [], toilets: [], ev: [], atm: [], damage: [] } : {};
  for (const row of placeRows.value ?? []) {
    nodes[nodeTypes[row.category]].push({
      lat: row.latitude, lon: row.longitude, name: row.place, distance: Math.round(Math.sqrt(row.distance_squared)),
      note: row.note, source: "report"
    });
  }
  return { alerts, nodes };
}

function isFreshWeather(time, now) {
  return time + weatherMaxAge > now && time - weatherMaxAge <= now;
}

async function weatherEstimate(origin) {
  const latitude = Number(origin.lat.toFixed(2)) || 0;
  const roundedLongitude = Number(origin.lon.toFixed(2));
  const longitude = roundedLongitude === 180 ? -180 : roundedLongitude || 0;
  const key = latitude + "," + longitude;
  const prior = weatherCache.get(key);
  if (prior && prior.expires > Date.now()) return prior.result;
  weatherCache.delete(key);
  if (weatherCache.size >= 64) weatherCache.delete(weatherCache.keys().next().value);
  const params = new URLSearchParams({
    latitude: latitude.toFixed(2), longitude: longitude.toFixed(2),
    current: "precipitation", timezone: "GMT"
  });
  const result = (async () => {
    try {
      const response = await fetch("https://api.open-meteo.com/v1/forecast?" + params, { signal: AbortSignal.timeout(3500) });
      if (!response.ok) return null;
      const { current } = await response.json();
      if (!Number.isFinite(current?.precipitation) || current.precipitation < 0 ||
          !Number.isFinite(current.interval) || current.interval <= 0) return null;
      const timestamp = current.time;
      if (typeof timestamp !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(timestamp)) return null;
      const time = Date.parse(timestamp + "Z");
      if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, timestamp.length) !== timestamp) return null;
      if (!isFreshWeather(time, Date.now())) return null;
      return { mm: current.precipitation, interval: current.interval, time };
    } catch {
      return null;
    }
  })();
  const entry = { expires: Date.now() + 180000, result };
  weatherCache.set(key, entry);
  const estimate = await result;
  if (weatherCache.get(key) === entry) {
    entry.expires = estimate ? Math.min(entry.expires, estimate.time + weatherMaxAge) : Date.now() + 15000;
  }
  return estimate;
}
const localPharmacy = {
  name: "Sarker Pharmacy", address: "ভাদুরীপাড়া, মধ্যপাড়া",
  url: "https://socialbangla.com/listing/sarker-pharmacy-ihqtn"
};

export async function lookupLocation(request, db, liveOnly = false) {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const params = new URL(request.url).searchParams;
  const point = parsePoint(params.get("lat"), params.get("lon"));
  if (!point) {
    return Response.json({ error: "ম্যাপে সঠিক লোকেশন বেছে নিন।" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const [lat, lon] = normalizePoint(...point);
  const origin = { lat, lon };
  const sourcesReady = Promise.all([
    liveOnly ? null : mapDetails(origin, params.get("retry") === "1"),
    weatherEstimate(origin)
  ]);
  const [[map, weather], reports] = await Promise.all([
    sourcesReady,
    nearbyReports(origin, db, liveOnly, sourcesReady)
  ]);
  const live = {
    alerts: reports.alerts ?? {},
    weather: weather && isFreshWeather(weather.time, Date.now()) ? weather : null,
    reportsAvailable: reports.alerts !== null
  };
  const headers = { "Cache-Control": "no-store" };
  if (liveOnly) return Response.json(live, { headers });
  const inMadhyapara = Math.hypot(...pointOffset(origin, { lat: 25.55009, lon: 89.06561 })) <= 1500;
  const directory = inMadhyapara && !map?.pharmacy.length && !reports.nodes.pharmacy?.length ? [localPharmacy] : [];
  return Response.json({ map, live, nodes: reports.nodes, directory, searchRadius, roadRadius }, { headers });
}
