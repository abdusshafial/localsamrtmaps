const bengaliDigits = "০১২৩৪৫৬৭৮৯";

function coordinateNumber(text) {
  const decimal = text.trim().replace(/[০-৯]/g, (digit) => bengaliDigits.indexOf(digit)).replaceAll("−", "-");
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(decimal) ? Number(decimal) : NaN;
}

export const savedPointLimit = 20;
export const savedPointKey = "localpulse.savedPoints";
export const savedPointNameLimit = 60;

export function normalizeSavedPointName(name) {
  if (typeof name !== "string") return "";
  return name.trim().toWellFormed().slice(0, savedPointNameLimit).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
}

function savedEntry(value) {
  const point = Array.isArray(value) ? value : value?.point;
  if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite) ||
      Math.abs(point[0]) > 85 || Math.abs(point[1]) > 180) return null;
  const name = normalizeSavedPointName(value.name);
  return { point: normalizePoint(...point), name };
}

export function normalizePoint(latitude, longitude) {
  const wrapped = Math.abs(longitude) <= 180 ? longitude : ((longitude % 360 + 540) % 360) - 180;
  const lon = Number(wrapped.toFixed(5));
  return [Number(latitude.toFixed(5)) || 0, lon === 180 ? -180 : lon || 0];
}

export function savedPointID(point) {
  return normalizePoint(...point).join(",");
}

export function parseSavedBackup(text) {
  const entries = JSON.parse(text);
  if (!Array.isArray(entries)) throw new TypeError("Expected a list of places");
  const places = entries.map(savedEntry);
  if (places.some((entry) => !entry)) throw new TypeError("Invalid saved coordinates");
  return places;
}

export function mergeSavedPoints(current, imported) {
  const byCoordinates = new Map();
  for (const entry of [...current, ...imported]) {
    const id = savedPointID(entry.point);
    if (!byCoordinates.has(id)) byCoordinates.set(id, entry);
  }
  return [...byCoordinates.values()].slice(0, savedPointLimit);
}

export function savePoint(current, point, name) {
  const id = savedPointID(point);
  const previous = current.find((entry) => savedPointID(entry.point) === id);
  if (!previous && current.length >= savedPointLimit) return null;
  return [{ point: normalizePoint(...point), name: normalizeSavedPointName(name) || previous?.name || "" },
    ...current.filter((entry) => savedPointID(entry.point) !== id)];
}

export function readSavedPoints(storage) {
  try {
    const values = JSON.parse(storage.getItem(savedPointKey) ?? "[]");
    return Array.isArray(values) ? mergeSavedPoints([], values.map(savedEntry).filter(Boolean)) : [];
  } catch {
    return [];
  }
}

export function parsePointPair(text) {
  const coordinates = text.split(",");
  return coordinates.length === 2 ? parsePoint(...coordinates) : null;
}

export function parsePoint(latitude, longitude) {
  if (!latitude?.trim() || !longitude?.trim()) return null;
  const lat = coordinateNumber(latitude);
  const lon = coordinateNumber(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return null;
  return [lat, lon];
}
