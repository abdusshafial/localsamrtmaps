import { lookupLocation } from "./lookup.js";
import { categories, durations, radii } from "./public/categories.js";

const reportFields = `id, category, latitude, longitude, radius, place, note,
  created_at AS createdAt, expires_at AS expiresAt`;
const json = (content, status = 200) =>
  Response.json(content, { status, headers: { "Cache-Control": "no-store" } });
const error = (message, status) => json({ error: message }, status);

const reportLongitude = (longitude) => longitude === 180 ? -180 : longitude;

function validateReport(body) {
  if (!body || typeof body !== "object") return null;
  const { id, category, latitude, longitude, radius, place, note, duration } = body;
  if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
      typeof category !== "string" || !Object.hasOwn(categories, category) ||
      !Number.isFinite(latitude) || Math.abs(latitude) > 85 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      !radii.includes(radius) || typeof place !== "string" || place.length > 80 ||
      typeof note !== "string" || note.length > 280) return null;

  const live = categories[category].type === "live";
  if ((live && !durations.includes(duration)) || (!live && (duration !== null || radius !== 0))) return null;
  return { id, category, latitude, longitude: reportLongitude(longitude), radius,
    place: place.trim().toWellFormed(), note: note.trim().toWellFormed(), duration };
}

export async function handleReports(request, db) {
  if (request.method === "GET") {
    const now = Date.now();
    const archive = new URL(request.url).searchParams.get("view") === "archive";
    const visibility = archive ? "expires_at <= ?" : "(expires_at IS NULL OR expires_at > ?)";
    const order = archive ? "expires_at DESC, id DESC" : "created_at DESC, id DESC";
    const reports = await db.all(`SELECT ${reportFields} FROM reports WHERE ${visibility} ORDER BY ${order} LIMIT 300`, now);
    const hasCommunityReports = reports.length > 0 || Boolean(await db.first("SELECT 1 FROM reports LIMIT 1"));
    return json({ reports, hasCommunityReports });
  }
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
  }
  if (request.headers.get("origin") && request.headers.get("origin") !== new URL(request.url).origin) {
    return error("অনুরোধের উৎস গ্রহণযোগ্য নয়।", 403);
  }
  const mediaType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    return error("JSON ফরম্যাটে রিপোর্ট পাঠান।", 415);
  }

  const bodyLimit = 8192;
  const oversized = () => error("রিপোর্টটি অনুমোদিত আকারের চেয়ে বড়।", 413);
  if (Number(request.headers.get("content-length")) > bodyLimit) return oversized();

  let body;
  try {
    const chunks = request.body?.getReader();
    let size = 0;
    let raw = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    if (!chunks) return error("রিপোর্টের তথ্য পাওয়া যায়নি।", 400);
    for (;;) {
      const { value, done } = await chunks.read();
      if (done) break;
      size += value.byteLength;
      if (size > bodyLimit) {
        void chunks.cancel().catch(() => {});
        return oversized();
      }
      raw += decoder.decode(value, { stream: true });
    }
    body = JSON.parse(raw + decoder.decode());
  } catch {
    return error("রিপোর্টের তথ্য পড়া যায়নি।", 400);
  }
  const report = validateReport(body);
  if (!report) return error("ক্যাটাগরি, লোকেশন ও সময়সীমা যাচাই করুন।", 422);

  const { id, category, latitude, longitude, radius, place, note, duration } = report;
  const now = Date.now();
  const expiresAt = duration === null ? null : now + duration * 3_600_000;
  await db.run(`INSERT INTO reports (id, category, latitude, longitude, radius, place, note, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    id, category, latitude, longitude, radius, place, note, now, expiresAt);
  const saved = await db.first(`SELECT ${reportFields} FROM reports WHERE id = ?`, id);
  if (saved.category !== category || saved.latitude !== latitude ||
      reportLongitude(saved.longitude) !== longitude ||
      saved.radius !== radius || saved.place !== place || saved.note !== note ||
      (saved.expiresAt === null ? null : (saved.expiresAt - saved.createdAt) / 3_600_000) !== duration) {
    return error("এই রিপোর্ট আইডি আগেই ব্যবহৃত হয়েছে।", 409);
  }
  return json({ report: saved }, 201);
}

export async function serve(request, db, assets) {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/health") {
    if (request.method === "HEAD") return new Response(null, { headers: { "Cache-Control": "no-store" } });
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    return json({ status: "ok" });
  }
  if (pathname === "/api/location" || pathname === "/api/location/live") {
    return lookupLocation(request, db, pathname.endsWith("/live"));
  }
  if (pathname === "/api/reports") {
    try {
      return await handleReports(request, db);
    } catch (failure) {
      console.error(failure);
      return error("রিপোর্ট সেবা সাময়িকভাবে পাওয়া যাচ্ছে না।", 503);
    }
  }
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const asset = await assets(pathname);
  if (!asset) {
    return new Response(request.method === "HEAD" ? null : "পৃষ্ঠা পাওয়া যায়নি।", {
      status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" }
    });
  }
  return new Response(request.method === "HEAD" ? null : asset.body, {
    headers: {
      "Content-Type": asset.type,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin"
    }
  });
}
