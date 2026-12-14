import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { serve } from "../api.js";
import { findMapDetails } from "../lookup.js";

const migration = readFileSync(new URL("../drizzle/0000_reports.sql", import.meta.url), "utf8");
const origin = "https://localpulse.test";
const report = {
  id: "985b6a89-90c0-4bad-974c-d22376cca051",
  category: "power", latitude: 25.55009, longitude: 89.06561,
  radius: 150, place: "মধ্যপাড়া", note: "বিদ্যুৎ নেই", duration: 2
};

function connect(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(migration);
  return {
    run: (sql, ...parameters) => sqlite.prepare(sql).run(...parameters),
    all: (sql, ...parameters) => sqlite.prepare(sql).all(...parameters),
    first: (sql, ...parameters) => sqlite.prepare(sql).get(...parameters)
  };
}

function postReport(body, headers = { "Content-Type": "Application/JSON; charset=utf-8" }) {
  return new Request(origin + "/api/reports", { method: "POST", headers, body });
}

test("stores a report once, returns its original timestamps on retry and rejects a conflicting edit", async (t) => {
  const db = connect(t);
  const post = async (entry) => serve(postReport(JSON.stringify(entry)), db);
  const first = await post(report);
  assert.equal(first.status, 201);
  const saved = await first.json();
  assert.equal(saved.report.expiresAt - saved.report.createdAt, 2 * 3_600_000);
  const retry = await post(report);
  assert.equal(retry.status, 201);
  assert.deepEqual(await retry.json(), saved);
  assert.equal((await post({ ...report, note: "ভিন্ন তথ্য" })).status, 409);
  const listing = await serve(new Request(origin + "/api/reports"), db);
  assert.deepEqual(await listing.json(), { reports: [saved.report], hasCommunityReports: true });
});

test("accepts date-line report retries across either longitude representation", async (t) => {
  const db = connect(t);
  const submit = (entry) => serve(postReport(JSON.stringify(entry)), db);
  const east = { ...report, longitude: 180 };
  const west = { ...report, longitude: -180 };
  const first = await submit(east);
  assert.equal(first.status, 201);
  assert.equal((await first.json()).report.longitude, -180);
  assert.equal((await submit(west)).status, 201);
  db.run("UPDATE reports SET longitude = 180 WHERE id = ?", report.id);
  assert.equal((await submit(west)).status, 201);
  assert.equal((await submit({ ...west, longitude: -179.99999 })).status, 409);
  assert.equal(db.first("SELECT count(*) AS count FROM reports").count, 1);
});

test("stores and retries report text with an unpaired surrogate consistently", async (t) => {
  const db = connect(t);
  const entry = { ...report, place: "Market\uD800", note: "\uDC00Near the entrance" };
  const post = () => serve(postReport(JSON.stringify(entry)), db);
  const first = await post();
  assert.equal(first.status, 201);
  const saved = await first.json();
  assert.equal(saved.report.place, "Market\uFFFD");
  assert.equal(saved.report.note, "\uFFFDNear the entrance");
  const retry = await post();
  assert.equal(retry.status, 201);
  assert.deepEqual(await retry.json(), saved);
  assert.equal(db.first("SELECT count(*) AS count FROM reports").count, 1);
});

test("starts a report timer after reading its body", async (t) => {
  const db = connect(t);
  const original = Date.now();
  const now = t.mock.method(Date, "now", () => original);
  const body = new ReadableStream({
    pull(controller) {
      now.mock.mockImplementation(() => original + 10_000);
      controller.enqueue(new TextEncoder().encode(JSON.stringify(report)));
      controller.close();
    }
  });
  const response = await serve(new Request(origin + "/api/reports", {
    method: "POST", headers: { "Content-Type": "application/json" }, body, duplex: "half"
  }), db);
  const { report: saved } = await response.json();
  assert.equal(saved.createdAt, original + 10_000);
  assert.equal(saved.expiresAt, saved.createdAt + 2 * 3_600_000);
});

test("rejects report bodies above the limit or with malformed UTF-8", async (t) => {
  const db = connect(t);
  const large = await serve(postReport(JSON.stringify({ ...report, note: "অ".repeat(3000) })), db);
  assert.equal(large.status, 413);
  const invalid = await serve(postReport(Uint8Array.of(0x7b, 0xff, 0x7d)), db);
  assert.equal(invalid.status, 400);
  assert.equal(db.first("SELECT count(*) AS count FROM reports").count, 0);
});

test("recognizes a paved road and ignores incomplete or restricted map features", () => {
  const point = { lat: 25, lon: 89 };
  const elements = [
    null,
    { ...point, tags: { amenity: "pharmacy", access: "no" } },
    { ...point, lon: 449, tags: { amenity: "pharmacy", name: "Invalid longitude" } },
    { tags: { highway: "service", name: "Invalid road" }, geometry: [
      { lat: 25, lon: 449 }, { lat: 25, lon: 449.001 }
    ] },
    { ...point, tags: { amenity: "pharmacy", name: "Public pharmacy", opening_hours: "24/7" } },
    { tags: { highway: "construction", name: "Closed" }, geometry: [point, point] },
    { tags: { highway: "service", access: "private", name: "Private", smoothness: "impassable" }, geometry: [point, point] },
    { tags: { highway: "service", access: "no", name: "Restricted", smoothness: "impassable" }, geometry: [point, point] },
    { tags: { highway: "service", surface: "gravel", name: "Incomplete" }, geometry: [point, { lat: 25 }] },
    { tags: { highway: "residential", surface: "asphalt", name: "Open" }, geometry: [
      { lat: 25.0004, lon: 88.9999 }, { lat: 25.0004, lon: 89.0001 }
    ] }
  ];
  const details = findMapDetails(point, elements);
  assert.deepEqual(details.pharmacy.map(({ name, open24 }) => [name, open24]), [["Public pharmacy", true]]);
  assert.deepEqual(details.damage, []);
  assert.equal(details.road.name, "Open");
  assert.equal(details.road.type, "paved");
  assert.equal(details.road.distance, 44);
});

test("falls back to a valid feature position when the center is malformed", () => {
  const point = { lat: 24, lon: 90 };
  const { pharmacy } = findMapDetails(point, [{
    ...point, center: { lat: 24, lon: 900 }, tags: { amenity: "pharmacy" }
  }]);
  assert.equal(pharmacy.length, 1);
  assert.equal(pharmacy[0].distance, 0);
});

test("locates a road across the date line only when the selected point is nearby", () => {
  const road = {
    tags: { highway: "primary", smoothness: "impassable", name: "Date line" },
    geometry: [{ lat: 0, lon: 179.999 }, { lat: 0, lon: -179.999 }]
  };
  for (const lon of [180, -180]) {
    const details = findMapDetails({ lat: 0, lon }, [road]);
    assert.equal(details.road?.distance, 0);
    assert.equal(details.damage[0]?.lon, -180);
  }
  const distant = findMapDetails({ lat: 0, lon: 0 }, [road]);
  assert.equal(distant.road, null);
  assert.deepEqual(distant.damage, []);
});

test("returns a live report that crosses the antimeridian", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const db = connect(t);
  const entry = { ...report, latitude: 25, longitude: 179.9999 };
  assert.equal((await serve(postReport(JSON.stringify(entry)), db)).status, 201);
  const response = await serve(new Request(origin + "/api/location/live?lat=25&lon=-179.9999"), db);
  const { alerts, reportsAvailable, weather } = await response.json();
  assert.equal(reportsAvailable, true);
  assert.equal(alerts.power.place, report.place);
  assert.equal(alerts.power.note, report.note);
  assert.equal(weather, null);

  const unavailable = await serve(new Request(origin + "/api/location/live?lat=25&lon=-179.9999"), {
    async all() { throw new Error("Database unavailable"); }
  });
  assert.equal((await unavailable.json()).reportsAvailable, false);
});

test("keeps the available community data when either lookup query fails", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const db = connect(t);
  const entry = { ...report, latitude: 22.7, longitude: 88.3 };
  assert.equal((await serve(postReport(JSON.stringify(entry)), db)).status, 201);
  db.run(`INSERT INTO reports (id, category, latitude, longitude, radius, place, created_at)
    VALUES ('community-atm', 'atm', 22.7, 88.3, 0, 'Community ATM', ?)`, Date.now());

  const get = async (failedQuery) => {
    const response = await serve(new Request(origin + "/api/location?lat=22.7&lon=88.3"), {
      all(sql, ...values) {
        if (sql.includes(failedQuery)) throw new Error("Query unavailable");
        return db.all(sql, ...values);
      }
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const missingPlaces = await get("expires_at IS NULL");
  assert.equal(missingPlaces.live.reportsAvailable, true);
  assert.equal(missingPlaces.live.alerts.power.note, entry.note);
  assert.deepEqual(missingPlaces.nodes, {});

  const missingAlerts = await get("expires_at > ?");
  assert.equal(missingAlerts.live.reportsAvailable, false);
  assert.deepEqual(missingAlerts.live.alerts, {});
  assert.equal(missingAlerts.nodes.atm[0].name, "Community ATM");
});

test("finds the newest covering alert beyond the old limit of 200 nearby reports", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const db = connect(t);
  const now = Date.now();
  const insert = (id, category, latitude, note, createdAt, expiresAt) =>
    db.run(`INSERT INTO reports (id, category, latitude, longitude, radius, note, created_at, expires_at)
      VALUES (?, ?, ?, 88, 0, ?, ?, ?)`, id, category, latitude, note, createdAt, expiresAt);

  insert("older", "power", 22, "Older alert", now - 4000, now + 60000);
  insert("covering", "power", 22.0008, "Covers the lookup", now - 3000, now + 60000);
  for (let i = 0; i < 205; i++) {
    insert("place-" + i, "atm", 22, "", now - 2000 + i, null);
    insert("out-of-range-" + i, "power", 22.001, "", now - 2000 + i, now + 60000);
  }
  const full = await serve(new Request(origin + "/api/location?lat=22&lon=88"), db);
  const live = await serve(new Request(origin + "/api/location/live?lat=22&lon=88"), db);
  assert.equal((await full.json()).live.alerts.power.note, "Covers the lookup");
  assert.equal((await live.json()).alerts.power.note, "Covers the lookup");
});

test("finds nearby community places across categories in a crowded lookup", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const db = connect(t);
  const now = Date.now();
  const insert = (id, category, latitude, longitude, place, createdAt) =>
    db.run(`INSERT INTO reports (id, category, latitude, longitude, radius, place, created_at)
      VALUES (?, ?, ?, ?, 0, ?, ?)`, id, category, latitude, longitude, place, createdAt);
  insert("closest", "atm", 1, -179.99999, "Closest", now - 1000);
  insert("pharmacy", "pharmacy", 1.009, -179.99999, "Across the date line", now - 1000);
  for (let i = 0; i < 205; i++) {
    insert("atm-" + i, "atm", 1.001, 180, "Nearby", now + i);
    insert("outside-" + i, "toilet", 1.012, -179.988, "Outside the radius", now + i);
  }
  const response = await serve(new Request(origin + "/api/location?lat=1&lon=179.99999"), db);
  const { nodes } = await response.json();
  assert.equal(nodes.atm[0]?.name, "Closest");
  assert.equal(nodes.pharmacy[0]?.name, "Across the date line");
  assert.deepEqual(nodes.toilets, []);
  assert.equal(nodes.atm.length + nodes.pharmacy.length, 200);
});

test("falls back to the default map name when a Bengali name is blank", () => {
  const point = { lat: 24, lon: 90 };
  const { atm, road, damage } = findMapDetails(point, [
    { ...point, tags: { amenity: "atm", name: "ATM", "name:bn": "  " } },
    { geometry: [point, { ...point, lon: 90.001 }],
      tags: { highway: "service", smoothness: "impassable", name: "Service Road", "name:bn": "" } }
  ]);
  assert.equal(atm[0].name, "ATM");
  assert.equal(road.name, "Service Road");
  assert.equal(damage[0].name, "Service Road");
});

test("deduplicates repeated map records without merging node and way IDs", () => {
  const point = { lat: 24, lon: 90 };
  const tags = { amenity: "pharmacy" };
  const node = { ...point, type: "node", id: 10, tags };
  const way = { center: point, type: "way", id: 10, tags };
  assert.equal(findMapDetails(point, [node, node, way]).pharmacy.length, 2);
});

test("keeps the closer position when mirrors repeat an amenity", () => {
  const point = { lat: 24, lon: 90 };
  const pharmacy = { type: "way", id: 1, tags: { amenity: "pharmacy", atm: "yes" } };
  const far = { ...pharmacy, center: { lat: 24.005, lon: 90 } };
  const near = { ...pharmacy, center: { lat: 24.001, lon: 90 } };
  for (const elements of [[far, near], [near, far]]) {
    const { pharmacy: results, atm } = findMapDetails(point, elements);
    assert.deepEqual(results.map(({ lat, distance }) => [lat, distance]), [[24.001, 111]]);
    assert.deepEqual(atm, results);
  }
});

test("keeps a facility and its ATM visible as separate category results", () => {
  const point = { lat: 24, lon: 90 };
  const facility = { ...point, type: "node", id: 7,
    tags: { amenity: "pharmacy", atm: "yes", name: "Pharmacy with ATM" } };
  const { pharmacy, atm } = findMapDetails(point, [facility, facility]);
  assert.deepEqual(pharmacy.map(({ name }) => name), ["Pharmacy with ATM"]);
  assert.deepEqual(atm.map(({ name }) => name), ["Pharmacy with ATM"]);
});

test("chooses the five nearest amenities even when displayed distances match", () => {
  const point = { lat: 0, lon: 0 };
  const elements = Array.from({ length: 6 }, (_, i) => ({
    lat: 0, lon: (10.3 - i * 0.1) / 111195,
    tags: { amenity: "atm", name: String(i) }
  }));
  const { atm } = findMapDetails(point, elements);
  assert.deepEqual(atm.map(({ name }) => name), ["5", "4", "3", "2", "1"]);
  assert.ok(atm.every(({ distance }) => distance === 10));
});

test("uses each representation of a way returned with both center and geometry", () => {
  const point = { lat: 24, lon: 90 };
  const way = { type: "way", id: 25, tags: { amenity: "toilets", highway: "pedestrian", surface: "paved" } };
  const center = { ...way, center: point };
  const geometry = { ...way, geometry: [point, { lat: 24, lon: 90.001 }] };
  for (const elements of [[center, geometry, center], [geometry, center, geometry]]) {
    const details = findMapDetails(point, elements);
    assert.equal(details.toilets.length, 1);
    assert.equal(details.road?.type, "paved");
  }
});

test("ignores a road whose vertices mark only one position", () => {
  const point = { lat: 24, lon: -180 };
  const details = findMapDetails(point, [{
    tags: { highway: "residential", smoothness: "impassable" },
    geometry: [point, { ...point, lon: 180 }, point]
  }]);
  assert.equal(details.road, null);
  assert.deepEqual(details.damage, []);
});

test("ignores area outlines when finding a nearby road or obstruction", () => {
  const point = { lat: 24, lon: 90 };
  const plaza = {
    tags: { highway: "pedestrian", area: "yes", surface: "paved", smoothness: "impassable" },
    geometry: [point, { lat: 24, lon: 90.001 }, { lat: 24.001, lon: 90.001 }, point]
  };
  const street = {
    tags: { highway: "residential", surface: "gravel", name: "Nearby street" },
    geometry: [{ lat: 24.0002, lon: 90 }, { lat: 24.0002, lon: 90.001 }]
  };
  const { road, damage } = findMapDetails(point, [plaza, street]);
  assert.equal(road?.name, "Nearby street");
  assert.equal(road?.type, "unpaved");
  assert.deepEqual(damage, []);
});

test("keeps the nearest geometry when map responses repeat a road", () => {
  const point = { lat: 24, lon: 90 };
  const way = { type: "way", id: 25, tags: { highway: "residential", smoothness: "impassable" } };
  const far = { ...way, geometry: [{ lat: 24.001, lon: 90 }, { lat: 24.001, lon: 90.001 }] };
  const near = { ...way, geometry: [{ lat: 24.0001, lon: 90 }, { lat: 24.0001, lon: 90.001 }] };
  for (const elements of [[far, near], [near, far]]) {
    const { road, damage } = findMapDetails(point, elements);
    assert.equal(road?.distance, 11);
    assert.deepEqual(damage.map(({ distance, lat }) => [distance, lat]), [[11, 24.0001]]);
  }
});

test("prefers the complete mirror and preserves partial results if both mirrors fail", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async (url) => {
    if (url.includes("open-meteo")) return new Response(null, { status: 503 });
    const { data } = Object.fromEntries(new URL(url).searchParams);
    const firstMirror = url.includes("private.coffee");
    const elements = [{ lat: 23.1, lon: 90, tags: { amenity: "pharmacy" } }];
    if (firstMirror) return Response.json({ elements, remark: "Partial results" });
    return data.includes("23.1,90") ? Response.json({ elements }) : new Response(null, { status: 503 });
  });
  const db = connect(t);
  const get = async (latitude) => {
    const res = await serve(new Request(origin + "/api/location?lat=" + latitude + "&lon=90"), db);
    return (await res.json()).map;
  };
  assert.equal((await get(23.1)).source, "live");
  assert.equal((await get(23.1001)).source, "partial");
  assert.equal(mock.mock.calls.filter(({ arguments: args }) => args[0].includes("overpass-api.de")).length, 2);
});

test("combines usable, distinct results from incomplete mirrors", async (t) => {
  const point = { lat: 23.25, lon: 90 };
  const pharmacy = { ...point, type: "node", id: 1, tags: { amenity: "pharmacy" } };
  const atm = { ...point, type: "node", id: 2, tags: { amenity: "atm" } };
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.includes("open-meteo")) return new Response(null, { status: 503 });
    const elements = url.includes("private.coffee") ? [pharmacy] : [pharmacy, atm];
    return Response.json({ elements, remark: "Incomplete" });
  });
  const db = connect(t);
  const response = await serve(new Request(origin + "/api/location?lat=23.25&lon=90"), db);
  const { map } = await response.json();
  assert.equal(map.source, "partial");
  assert.equal(map.pharmacy.length, 1);
  assert.equal(map.atm.length, 1);
  const empty = await serve(new Request(origin + "/api/location?lat=23.29&lon=90"), db);
  assert.equal((await empty.json()).map, null);
});

test("explicit retries refresh partial maps and share requests already in progress", async (t) => {
  let complete = false;
  let overpassCalls = 0;
  const point = { lat: 23.3, lon: 90 };
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.includes("open-meteo")) return new Response(null, { status: 503 });
    overpassCalls++;
    const elements = [{ ...point, tags: { amenity: "pharmacy" } }];
    if (complete) return Response.json({ elements });
    return Response.json({ elements, remark: "Partial results" });
  });
  const db = connect(t);
  const get = async (retry = false) => {
    const suffix = retry ? "&retry=1" : "";
    const response = await serve(new Request(origin + "/api/location?lat=23.3&lon=90" + suffix), db);
    return (await response.json()).map.source;
  };
  assert.equal(await get(), "partial");
  assert.equal(await get(), "partial");
  assert.equal(overpassCalls, 2);
  complete = true;
  assert.deepEqual(await Promise.all([get(true), get(true)]), ["live", "live"]);
  assert.equal(await get(true), "live");
  assert.equal(overpassCalls, 3);
});

test("retries a pending lookup if its first result is partial or unavailable", async (t) => {
  const firstMirrors = [Promise.withResolvers(), Promise.withResolvers()];
  const points = [23.31, 23.32];
  const calls = [0, 0];
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.includes("open-meteo")) return new Response(null, { status: 503 });
    const query = new URL(url).searchParams.get("data");
    const index = points.findIndex((latitude) => query.includes(latitude + ",90"));
    const call = ++calls[index];
    if (call === 1) return firstMirrors[index].promise;
    if (call === 2) return new Response(null, { status: 503 });
    return Response.json({ elements: [] });
  });
  const db = connect(t);
  const get = async (latitude, suffix = "") => {
    const response = await serve(new Request(origin + "/api/location?lat=" + latitude + "&lon=90" + suffix), db);
    return (await response.json()).map?.source ?? null;
  };
  for (const [index, latitude] of points.entries()) {
    const initial = get(latitude);
    const retries = [get(latitude, "&retry=1"), get(latitude, "&retry=1")];
    firstMirrors[index].resolve(index === 0
      ? Response.json({ elements: [{ lat: latitude, lon: 90, tags: { amenity: "pharmacy" } }], remark: "Partial" })
      : new Response(null, { status: 503 }));
    assert.equal(await initial, index === 0 ? "partial" : null);
    assert.deepEqual(await Promise.all(retries), ["live", "live"]);
  }
  assert.deepEqual(calls, [3, 3]);
});

test("uses the bundled Madhyapara map when requests fail", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const response = await serve(new Request(origin + "/api/location?lat=25.55009&lon=89.06561"), connect(t));
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.map.source, "snapshot");
  assert.equal(data.searchRadius, 1500);
});

test("tries the second map mirror when refreshing a cached snapshot", async (t) => {
  let secondaryCalls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.includes("overpass-api.de")) {
      secondaryCalls++;
      return Response.json({ elements: [] });
    }
    return new Response(null, { status: 503 });
  });
  const db = connect(t);
  const get = async (suffix = "") => {
    const response = await serve(new Request(origin + "/api/location?lat=25.551&lon=89.06561" + suffix), db);
    return (await response.json()).map.source;
  };
  assert.equal(await get(), "snapshot");
  assert.equal(secondaryCalls, 0);
  assert.equal(await get("&retry=1"), "live");
  assert.equal(secondaryCalls, 1);
});

test("honors an explicit retry while a lookup is falling back to the snapshot", async (t) => {
  const firstMirror = Promise.withResolvers();
  let primaryCalls = 0;
  let secondaryCalls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.includes("private.coffee") && ++primaryCalls === 1) return firstMirror.promise;
    if (url.includes("overpass-api.de")) {
      secondaryCalls++;
      return Response.json({ elements: [] });
    }
    return new Response(null, { status: 503 });
  });
  const db = connect(t);
  const get = async (suffix = "") => {
    const response = await serve(new Request(origin + "/api/location?lat=25.552&lon=89.06561" + suffix), db);
    return (await response.json()).map.source;
  };
  const initial = get();
  const retries = [get("&retry=1"), get("&retry=1")];
  firstMirror.resolve(new Response(null, { status: 503 }));
  assert.equal(await initial, "snapshot");
  assert.deepEqual(await Promise.all(retries), ["live", "live"]);
  assert.equal(primaryCalls, 2);
  assert.equal(secondaryCalls, 1);
});

test("shares a weather request across equivalent rounded coordinates", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const db = connect(t);
  const get = (params) => serve(new Request(origin + "/api/location/live?" + params), db);
  await Promise.all([get("lat=-0.001&lon=179.999"), get("lat=0.001&lon=-179.999")]);
  assert.equal(fetch.mock.calls.length, 1);
  const url = new URL(fetch.mock.calls[0].arguments[0]);
  assert.equal(url.searchParams.get("latitude"), "0.00");
  assert.equal(url.searchParams.get("longitude"), "-180.00");
});

test("refreshes cached rainfall when the observation reaches its age limit", async (t) => {
  const initial = Date.UTC(2026, 0, 1, 12);
  let now = initial;
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    const observed = calls++ === 0 ? initial - 59 * 60_000 : initial;
    return Response.json({ current: {
      precipitation: calls, interval: 900, time: new Date(observed).toISOString().slice(0, 16)
    } });
  });
  const db = connect(t);
  const get = async () => {
    const response = await serve(new Request(origin + "/api/location/live?lat=22.7&lon=90.5"), db);
    return (await response.json()).weather;
  };
  assert.equal((await get()).mm, 1);
  now += 59_000;
  assert.equal((await get()).mm, 1);
  now += 1000;
  assert.equal((await get()).mm, 2);
  assert.equal(calls, 2);
});

test("returns the next active alert when a newer one expires during a map lookup", async (t) => {
  const initial = Date.UTC(2026, 0, 1, 12);
  let now = initial;
  t.mock.method(Date, "now", () => now);
  const pendingMap = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", (url) => url.includes("open-meteo")
    ? new Response(null, { status: 503 })
    : pendingMap.promise);

  const db = connect(t);
  const addAlert = (id, place, createdAt, expiresAt) => db.run(
    "INSERT INTO reports (id, category, latitude, longitude, radius, place, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    id, "power", 22.75, 90.5, 150, place, createdAt, expiresAt
  );
  addAlert("older", "Older report", initial - 2000, initial + 2000);
  addAlert("newer", "Newer report", initial - 1000, initial + 1000);

  const params = "?lat=22.75&lon=90.5";
  const pending = serve(new Request(origin + "/api/location" + params), db);
  const current = await serve(new Request(origin + "/api/location/live" + params), db);
  assert.equal((await current.json()).alerts.power.place, "Newer report");
  now += 1000;
  pendingMap.resolve(Response.json({ elements: [] }));
  assert.equal((await (await pending).json()).live.alerts.power.place, "Older report");
});

test("omits rainfall that expires while waiting for map data", async (t) => {
  const initial = Date.UTC(2026, 0, 1, 12);
  let now = initial;
  t.mock.method(Date, "now", () => now);
  const pendingMap = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", async (url) => {
    if (!url.includes("open-meteo")) return pendingMap.promise;
    return Response.json({ current: {
      precipitation: 2, interval: 900, time: new Date(initial - 59 * 60_000).toISOString().slice(0, 16)
    } });
  });
  const db = connect(t);
  const params = "?lat=22.72&lon=90.5";
  const pending = serve(new Request(origin + "/api/location" + params), db);
  const live = await serve(new Request(origin + "/api/location/live" + params), db);
  assert.equal((await live.json()).weather.mm, 2);
  now += 60_000;
  pendingMap.resolve(Response.json({ elements: [] }));
  assert.equal((await (await pending).json()).live.weather, null);
});

test("omits weather with an invalid accumulation interval", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ current: {
    precipitation: 2, interval: 0, time: new Date().toISOString().slice(0, 16)
  } }));
  const response = await serve(new Request(origin + "/api/location/live?lat=22.6&lon=90.5"), connect(t));
  assert.equal((await response.json()).weather, null);
});

test("omits rainfall with an impossible observation date", async (t) => {
  t.mock.method(Date, "now", () => Date.UTC(2026, 2, 1, 0, 15));
  t.mock.method(globalThis, "fetch", async () => Response.json({ current: {
    precipitation: 2, interval: 900, time: "2026-02-29T00:00"
  } }));
  const response = await serve(new Request(origin + "/api/location/live?lat=22.61&lon=90.5"), connect(t));
  assert.equal((await response.json()).weather, null);
});

test("prevents caching location validation errors", async () => {
  for (const query of ["?lat=25", "?lat=86&lon=89", "?lat=25&lon=-181", "?lat=0x19&lon=89"]) {
    const response = await serve(new Request(origin + "/api/location" + query), {});
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
});

test("accepts Bengali coordinates on the location API", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const query = new URLSearchParams({ lat: "২৫.৫৫০০৯", lon: "৮৯.০৬৫৬১" });
  const response = await serve(new Request(origin + "/api/location?" + query), connect(t));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).map.source, "snapshot");
});

test("keeps expired alerts out of the active report feed", async (t) => {
  const db = connect(t);
  assert.equal((await serve(postReport(JSON.stringify(report)), db)).status, 201);
  const expiredID = "4e830ba1-ef94-468c-b77d-265a2073af8d";
  const now = Date.now();
  db.run(`INSERT INTO reports (id, category, latitude, longitude, radius, created_at, expires_at)
    VALUES (?, 'power', 25, 89, 150, ?, ?)`, expiredID, now - 100000, now - 1000);
  const active = await serve(new Request(origin + "/api/reports"), db);
  const archive = await serve(new Request(origin + "/api/reports?view=archive"), db);
  assert.deepEqual((await active.json()).reports.map(({ id }) => id), [report.id]);
  assert.deepEqual((await archive.json()).reports.map(({ id }) => id), [expiredID]);
});

test("returns a typed missing page with an empty HEAD response", async () => {
  const get = (method) => serve(new Request(origin + "/missing", { method }), {}, () => null);
  const missing = await get("GET");
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("Content-Type"), "text/plain; charset=utf-8");
  assert.ok(await missing.text());
  const head = await get("HEAD");
  assert.equal(head.status, 404);
  assert.equal(await head.text(), "");
  const post = await get("POST");
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("Allow"), "GET, HEAD");
});

test("serves the health endpoint and browser modules from the generated Worker", async () => {
  const project = new URL("../", import.meta.url);
  execFileSync(process.execPath, ["build.mjs"], { cwd: project });
  const { default: worker } = await import("../dist/server/index.js");
  const get = async (path, method = "GET") => worker.fetch(new Request(origin + path, { method }), {});
  assert.deepEqual(await (await get("/api/health")).json(), { status: "ok" });
  assert.equal((await get("/api/location?lat=0x19&lon=89")).status, 400);
  const page = await get("/");
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /id="report-form"/);
  assert.match(html, /id="coordinates-form"/);
  assert.match(html, /id="saved-panel"/);
  assert.match(html, /id="save-point-name"/);
  assert.match(html, /id="export-points"/);
  assert.match(html, /id="import-points"/);
  assert.match(html, /id="result-filter"/);
  assert.match(html, /id="share-value" type="text" readonly/);
  const locations = await get("/locations.js");
  assert.equal(locations.status, 200);
  assert.match(await locations.text(), /export function parsePoint/);
  const app = await get("/app.js");
  assert.match(await app.text(), /from "\.\/categories\.js"/);
  const categories = await get("/categories.js", "HEAD");
  assert.equal(categories.headers.get("Content-Type"), "text/javascript; charset=utf-8");
  assert.equal(await categories.text(), "");
});
