const bengaliDigits = "০১২৩৪৫৬৭৮৯";

function coordinateNumber(text) {
  const decimal = text.trim().replace(/[০-৯]/g, (digit) => bengaliDigits.indexOf(digit)).replaceAll("−", "-");
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(decimal) ? Number(decimal) : NaN;
}

export const savedPointLimit = 20;
export const savedPointKey = "localpulse.savedPoints";

export function readSavedPoints(storage) {
  try {
    const values = JSON.parse(storage.getItem(savedPointKey) ?? "[]");
    return Array.isArray(values) ? values.filter((point) =>
      Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) &&
      Math.abs(point[0]) <= 85 && Math.abs(point[1]) <= 180
    ).slice(0, savedPointLimit) : [];
  } catch {
    return [];
  }
}

export function parsePoint(latitude, longitude) {
  if (!latitude?.trim() || !longitude?.trim()) return null;
  const lat = coordinateNumber(latitude);
  const lon = coordinateNumber(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return null;
  return [lat, lon];
}
