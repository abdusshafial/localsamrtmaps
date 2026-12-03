const bengaliDigits = "০১২৩৪৫৬৭৮৯";

function coordinateNumber(text) {
  const decimal = text.trim().replace(/[০-৯]/g, (digit) => bengaliDigits.indexOf(digit)).replaceAll("−", "-");
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(decimal) ? Number(decimal) : NaN;
}

export function parsePoint(latitude, longitude) {
  if (!latitude?.trim() || !longitude?.trim()) return null;
  const lat = coordinateNumber(latitude);
  const lon = coordinateNumber(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return null;
  return [lat, lon];
}
