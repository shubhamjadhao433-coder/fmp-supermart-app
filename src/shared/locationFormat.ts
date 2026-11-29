export function isValidCoordClient(lat: unknown, lng: unknown): boolean {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return false;
  if (typeof lat === 'boolean' || typeof lng === 'boolean') return false;
  if (typeof lat === 'string' && lat.trim() === '') return false;
  if (typeof lng === 'string' && lng.trim() === '') return false;
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) return false;
  if (numLat < -90 || numLat > 90) return false;
  if (numLng < -180 || numLng > 180) return false;
  if (numLat === 0 && numLng === 0) return false;
  return true;
}

/**
 * Formats geographic distance cleanly in metres (< 1 km) or kilometres (>= 1 km).
 * Returns null if distance is missing or invalid so UI never shows fake "0 km".
 */
export function formatDistanceLabel(distanceKm?: number | null): string | null {
  if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm) || distanceKm < 0) {
    return null;
  }
  if (distanceKm < 1) {
    const meters = Math.round(distanceKm * 1000);
    if (meters < 50) {
      return '< 50 m away';
    }
    return `${meters} m away`;
  }
  const roundedKm = Math.round(distanceKm * 10) / 10;
  return `${roundedKm % 1 === 0 ? roundedKm.toFixed(0) : roundedKm.toFixed(1)} km away`;
}
