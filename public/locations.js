const bengaliDigits = "০১২৩৪৫৬৭৮৯";

function coordinateNumber(text) {
  return Number(text.replace(/[০-৯]/g, (digit) => bengaliDigits.indexOf(digit)).replaceAll("−", "-"));
}

export function parsePoint(latitude, longitude) {
  if (!latitude?.trim() || !longitude?.trim()) return null;
  const lat = coordinateNumber(latitude);
  const lon = coordinateNumber(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return null;
  return [lat, lon];
}
