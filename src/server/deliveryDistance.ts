export interface RoadDistanceResult {
  distance_km: number;
  duration_mins: number | null;
  source: 'osrm' | 'haversine_fallback';
}

export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  if (lat === null || undefined === lat || lng === null || undefined === lng) return false;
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

export function evaluateStoreScheduleStatus(
  store: {
    is_open?: boolean;
    opening_time?: string | null;
    closing_time?: string | null;
    weekly_closed_days?: string[];
  },
  now: Date = new Date()
): { schedule_open: boolean; schedule_status_text: string } {
  if (store.is_open === false) {
    return { schedule_open: false, schedule_status_text: 'Closed' };
  }

  try {
    const istParts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(now);

    const weekday = istParts.find(p => p.type === 'weekday')?.value || '';
    const hourStr = istParts.find(p => p.type === 'hour')?.value || '00';
    const minStr = istParts.find(p => p.type === 'minute')?.value || '00';
    const currentMins = (Number(hourStr) % 24) * 60 + Number(minStr);

    const closedDays = Array.isArray(store.weekly_closed_days) ? store.weekly_closed_days : [];
    if (weekday && closedDays.some(d => d.toLowerCase() === weekday.toLowerCase())) {
      return { schedule_open: false, schedule_status_text: `Closed Today (${weekday})` };
    }

    const openMatch = /^(\d{1,2}):(\d{2})$/.exec(String(store.opening_time || '').trim());
    const closeMatch = /^(\d{1,2}):(\d{2})$/.exec(String(store.closing_time || '').trim());
    if (openMatch && closeMatch) {
      const openMins = Number(openMatch[1]) * 60 + Number(openMatch[2]);
      const closeMins = Number(closeMatch[1]) * 60 + Number(closeMatch[2]);
      if (Number.isFinite(openMins) && Number.isFinite(closeMins) && openMins !== closeMins) {
        const withinHours =
          closeMins > openMins
            ? currentMins >= openMins && currentMins <= closeMins
            : currentMins >= openMins || currentMins <= closeMins;
        if (!withinHours) {
          return { schedule_open: false, schedule_status_text: 'Outside Store Hours' };
        }
      }
    }
  } catch {
    // Fallback to manual store open state
  }

  return { schedule_open: true, schedule_status_text: 'Open Now' };
}

export function calculateHaversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371; // Earth radius in km
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export async function calculateRoadDistanceKm(
  storeLat: number,
  storeLng: number,
  customerLat: number,
  customerLng: number
): Promise<RoadDistanceResult> {
  if (!isValidCoordinate(storeLat, storeLng) || !isValidCoordinate(customerLat, customerLng)) {
    throw new Error('Invalid store or delivery location coordinates.');
  }

  // Exact same coordinate
  if (Math.abs(storeLat - customerLat) < 0.00001 && Math.abs(storeLng - customerLng) < 0.00001) {
    return { distance_km: 0, duration_mins: 5, source: 'osrm' };
  }

  const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${storeLng},${storeLat};${customerLng},${customerLat}?overview=false`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(osrmUrl, {
      method: 'GET',
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'FMP-Supermart-India/1.0'
      },
      signal: controller.signal
    });
    clearTimeout(timer);

    if (response.ok) {
      const data = await response.json();
      if (data?.code === 'Ok' && Array.isArray(data?.routes) && data.routes.length > 0) {
        const route = data.routes[0];
        const meters = Number(route.distance);
        const seconds = Number(route.duration || 0);
        if (Number.isFinite(meters) && meters >= 0) {
          const km = Math.round((meters / 1000) * 100) / 100;
          const mins = Math.max(5, Math.round(seconds / 60));
          return {
            distance_km: km,
            duration_mins: mins,
            source: 'osrm'
          };
        }
      }
    }
  } catch (err: any) {
    console.warn('[OSRM] Road routing lookup fell back to Haversine estimate:', err?.message || err);
  }

  // Fallback road estimate (Haversine * 1.25 road tortuosity factor) when OSRM is unreachable
  const straightKm = calculateHaversineKm(storeLat, storeLng, customerLat, customerLng);
  const estimatedRoadKm = Math.round(straightKm * 1.25 * 100) / 100;
  const estimatedMins = Math.max(5, Math.round((estimatedRoadKm / 22) * 60));
  return {
    distance_km: estimatedRoadKm,
    duration_mins: estimatedMins,
    source: 'haversine_fallback'
  };
}
