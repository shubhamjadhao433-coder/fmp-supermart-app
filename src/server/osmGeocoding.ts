import { calculateHaversineKm, isValidCoordinate } from './deliveryDistance.ts';

export interface OsmSuggestion {
  id: string;
  title: string;
  subtitle: string;
  display_name: string;
  lat: number;
  lng: number;
  category: string;
  house_number?: string;
  street?: string;
  landmark?: string;
  locality?: string;
  village?: string;
  city?: string;
  district?: string;
  state?: string;
  postcode?: string;
  country?: string;
  distance_km: number | null;
  source: 'nominatim' | 'photon';
  is_nearby_fallback?: boolean;
}

export interface ReverseGeocodeResult {
  lat: number;
  lng: number;
  display_name: string;
  formatted_address: string;
  house_number?: string;
  street?: string;
  landmark: string;
  locality?: string;
  village?: string;
  city?: string;
  district?: string;
  state?: string;
  postcode?: string;
  country?: string;
  source: 'nominatim' | 'photon' | 'coordinates';
  network_error?: boolean;
}

export class LocationServiceUnavailableError extends Error {
  constructor(message = 'Location search providers are temporarily unreachable. Please try again or pick your area on the map.') {
    super(message);
    this.name = 'LocationServiceUnavailableError';
  }
}

const USER_AGENT = 'S-Kirana-India/1.0 (https://skirana.in)';

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const searchCache = new Map<string, CacheEntry<OsmSuggestion[]>>();
const reverseCache = new Map<string, CacheEntry<ReverseGeocodeResult>>();
const CACHE_TTL_MS = 5 * 60 * 1000;

function formatDistanceLabel(km: number): number {
  return Math.round(km * 10) / 10;
}

function normalizeReturnedPostcode(raw: unknown): string | undefined {
  const s = String(raw || '').trim();
  if (!s) return undefined;
  const digits = s.replace(/\D/g, '');
  if (/^\d{6}$/.test(digits)) return digits;
  return s;
}

function buildCompactAddress(
  addr: Record<string, any> | undefined,
  fallbackName: string,
  placeName?: string
): {
  formatted: string;
  house_number?: string;
  street?: string;
  landmark: string;
  locality?: string;
  village?: string;
  city?: string;
  district?: string;
  state?: string;
  postcode?: string;
  country?: string;
} {
  if (!addr || typeof addr !== 'object') {
    return { formatted: fallbackName, landmark: '' };
  }

  const houseNumber = String(addr.house_number || '').trim() || undefined;
  const building = String(addr.building || addr.house_name || '').trim();
  const road = String(addr.road || addr.pedestrian || addr.footway || addr.path || addr.street || '').trim();
  const streetParts: string[] = [];
  for (const seg of [building, road]) {
    if (seg && !streetParts.some(p => p.toLowerCase() === seg.toLowerCase())) {
      streetParts.push(seg);
    }
  }
  const street = streetParts.join(', ') || undefined;

  const poi = String(
    addr.amenity ||
      addr.shop ||
      addr.place_of_worship ||
      addr.historic ||
      addr.tourism ||
      addr.leisure ||
      addr.office ||
      ''
  ).trim();

  const localityRaw = String(
    addr.neighbourhood ||
      addr.suburb ||
      addr.quarter ||
      addr.residential ||
      addr.locality ||
      addr.city_district ||
      ''
  ).trim();
  const villageRaw = String(addr.village || addr.hamlet || '').trim();
  const cityRaw = String(addr.city || addr.town || addr.municipality || villageRaw || '').trim();
  const district = String(addr.state_district || addr.county || '').trim();
  const state = String(addr.state || '').trim();
  const postcode = normalizeReturnedPostcode(addr.postcode);
  const country = String(addr.country || '').trim();

  // Only treat placeName as landmark when it is a genuine POI/named feature, not a repetition of city/district/state/road
  const cleanPlaceName = String(placeName || '').trim();
  const structuralValues = new Set(
    [houseNumber, building, road, localityRaw, villageRaw, cityRaw, district, state, postcode, country]
      .filter((v): v is string => Boolean(v))
      .map(v => v.toLowerCase())
  );
  const derivedLandmark =
    poi ||
    (cleanPlaceName && !structuralValues.has(cleanPlaceName.toLowerCase()) ? cleanPlaceName : '') ||
    building;

  const parts: string[] = [];
  for (const part of [
    houseNumber,
    street,
    poi && !streetParts.some(s => s.toLowerCase() === poi.toLowerCase()) ? poi : '',
    localityRaw,
    villageRaw,
    cityRaw,
    district && district.toLowerCase() !== cityRaw.toLowerCase() ? district : '',
    state,
    postcode,
    country
  ]) {
    const clean = typeof part === 'string' ? part.trim() : '';
    if (clean && !parts.some(p => p.toLowerCase() === clean.toLowerCase())) {
      parts.push(clean);
    }
  }

  const formatted = parts.length > 0 ? parts.join(', ') : fallbackName;
  return {
    formatted,
    house_number: houseNumber,
    street,
    landmark: derivedLandmark.trim(),
    locality: localityRaw || undefined,
    village: villageRaw || undefined,
    city: cityRaw || undefined,
    district: district || undefined,
    state: state || undefined,
    postcode,
    country: country || undefined
  };
}

function categorizeType(rawClass?: string, rawType?: string): string {
  const c = (rawClass || '').toLowerCase();
  const t = (rawType || '').toLowerCase();
  if (c === 'highway' || t.includes('road') || t.includes('street') || t === 'residential') {
    return 'Road / Street';
  }
  if (c === 'amenity' || c === 'shop' || c === 'tourism' || c === 'historic' || t === 'place_of_worship') {
    return 'Landmark';
  }
  if (c === 'place' || c === 'boundary' || ['city', 'town', 'village', 'hamlet', 'suburb', 'neighbourhood', 'locality', 'state', 'union_territory', 'district'].includes(t)) {
    return 'Area / Locality';
  }
  if (c === 'railway' || t.includes('station') || t.includes('bus')) {
    return 'Transit Hub';
  }
  return 'Location';
}

interface FetchJsonOutcome {
  ok: boolean;
  data: any | null;
}

async function fetchJsonWithOutcome(url: string, timeoutMs = 4500): Promise<FetchJsonOutcome> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT
      },
      signal: controller.signal
    });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, data: null };
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) return { ok: false, data: null };
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, data: null };
  }
}

function mapNominatimItem(
  item: any,
  refLat?: number,
  refLng?: number,
  isNearbyFallback = false
): OsmSuggestion | null {
  const lat = Number(parseFloat(item?.lat).toFixed(6));
  const lng = Number(parseFloat(item?.lon).toFixed(6));
  if (!isValidCoordinate(lat, lng)) return null;

  const hasRef = isValidCoordinate(refLat, refLng);
  const dist = hasRef
    ? formatDistanceLabel(calculateHaversineKm(Number(refLat), Number(refLng), lat, lng))
    : null;
  const displayName = String(item?.display_name || '').trim();
  if (!displayName) return null;

  const parsed = buildCompactAddress(item?.address, displayName, item?.name);
  const parts = displayName.split(',').map((s: string) => s.trim()).filter(Boolean);
  const title = String(item?.name || parts[0] || parsed.formatted).trim();
  const subtitleParts = parts.filter(p => p.toLowerCase() !== title.toLowerCase()).slice(0, 4);

  return {
    id: `nom-${item.osm_type || 'x'}-${item.osm_id || `${lat}-${lng}`}`,
    title,
    subtitle: subtitleParts.join(', ') || parsed.formatted,
    display_name: parsed.formatted,
    lat,
    lng,
    category: categorizeType(item?.class || item?.category, item?.type),
    house_number: parsed.house_number,
    street: parsed.street,
    landmark: parsed.landmark,
    locality: parsed.locality,
    village: parsed.village,
    city: parsed.city,
    district: parsed.district,
    state: parsed.state,
    postcode: parsed.postcode,
    country: parsed.country,
    distance_km: dist,
    source: 'nominatim',
    is_nearby_fallback: isNearbyFallback
  };
}

function mapPhotonFeature(
  feature: any,
  refLat?: number,
  refLng?: number,
  isNearbyFallback = false
): OsmSuggestion | null {
  const coords = feature?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const lng = Number(parseFloat(coords[0]).toFixed(6));
  const lat = Number(parseFloat(coords[1]).toFixed(6));
  if (!isValidCoordinate(lat, lng)) return null;

  const props = feature?.properties || {};
  const countryRaw = String(props.country || '').trim();
  const country = countryRaw.toLowerCase();
  const countryCode = String(props.countrycode || '').toLowerCase();
  if (countryCode && countryCode !== 'in') return null;
  if (!countryCode && country && country !== 'india') return null;

  const hasRef = isValidCoordinate(refLat, refLng);
  const dist = hasRef
    ? formatDistanceLabel(calculateHaversineKm(Number(refLat), Number(refLng), lat, lng))
    : null;

  const name = String(props.name || props.street || props.locality || props.city || props.district || props.state || '').trim();
  if (!name) return null;

  const house_number = String(props.housenumber || '').trim() || undefined;
  const streetRaw = String(props.street || '').trim();
  const locality = String(props.locality || props.suburb || '').trim() || undefined;
  const village = props.osm_value === 'village' || props.osm_value === 'hamlet' ? String(props.name || '').trim() || undefined : undefined;
  const city = String(props.city || props.town || props.village || '').trim() || undefined;
  const district = String(props.district || props.county || '').trim() || undefined;
  const state = String(props.state || '').trim() || undefined;
  const postcode = normalizeReturnedPostcode(props.postcode);
  const isPoiFeature = ['amenity', 'shop', 'tourism', 'historic', 'building', 'office'].includes(
    String(props.osm_key || '').toLowerCase()
  );
  const street =
    props.osm_key === 'building' && props.name && streetRaw && props.name.toLowerCase() !== streetRaw.toLowerCase()
      ? `${props.name}, ${streetRaw}`
      : streetRaw || undefined;
  const landmark = isPoiFeature && props.name ? String(props.name).trim() : '';

  const addressParts: string[] = [];
  for (const field of [
    house_number,
    street,
    isPoiFeature ? props.name : '',
    locality,
    village,
    city,
    district && district !== city ? district : '',
    state,
    postcode,
    countryRaw
  ]) {
    const clean = typeof field === 'string' ? field.trim() : '';
    if (clean && !addressParts.some(p => p.toLowerCase() === clean.toLowerCase())) {
      addressParts.push(clean);
    }
  }

  const formatted = addressParts.join(', ') || name;
  const subtitle = addressParts
    .filter(p => p.toLowerCase() !== name.toLowerCase())
    .slice(0, 4)
    .join(', ');

  return {
    id: `pho-${props.osm_type || 'x'}-${props.osm_id || `${lat}-${lng}`}`,
    title: name,
    subtitle: subtitle || formatted,
    display_name: formatted,
    lat,
    lng,
    category: categorizeType(props.osm_key, props.osm_value),
    house_number,
    street,
    landmark,
    locality,
    village,
    city,
    district,
    state,
    postcode,
    country: countryRaw || undefined,
    distance_km: dist,
    source: 'photon',
    is_nearby_fallback: isNearbyFallback
  };
}

function deduplicateAndRank(items: OsmSuggestion[], query: string): OsmSuggestion[] {
  const tokens = query
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2);

  const unique: OsmSuggestion[] = [];
  for (const item of items) {
    const duplicate = unique.find(existing => {
      const distKm = calculateHaversineKm(existing.lat, existing.lng, item.lat, item.lng);
      const sameTitle = existing.title.toLowerCase() === item.title.toLowerCase();
      return distKm < 0.06 || (sameTitle && distKm < 0.5);
    });
    if (!duplicate) {
      unique.push(item);
    } else if (item.source === 'nominatim' && duplicate.source !== 'nominatim') {
      const idx = unique.indexOf(duplicate);
      unique[idx] = item;
    }
  }

  return unique
    .map(item => {
      const haystack = `${item.title} ${item.subtitle} ${item.display_name} ${item.postcode || ''}`.toLowerCase();
      const matchCount = tokens.reduce((acc, t) => acc + (haystack.includes(t) ? 1 : 0), 0);
      const titleStarts = tokens.some(t => item.title.toLowerCase().startsWith(t)) ? 2 : 0;
      const postcodeExact = /^\d{6}$/.test(query.trim()) && item.postcode === query.trim() ? 6 : 0;
      const localBonus =
        typeof item.distance_km === 'number'
          ? item.distance_km <= 10
            ? 3
            : item.distance_km <= 30
            ? 1
            : 0
          : 0;
      const distPenalty = typeof item.distance_km === 'number' ? item.distance_km * 0.005 : 0;
      const fallbackPenalty = item.is_nearby_fallback ? -3 : 0;
      const score = matchCount * 3 + titleStarts + postcodeExact + localBonus + fallbackPenalty - distPenalty;
      return { item, score };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const dA = a.item.distance_km ?? Number.MAX_SAFE_INTEGER;
      const dB = b.item.distance_km ?? Number.MAX_SAFE_INTEGER;
      return dA - dB;
    })
    .map(entry => entry.item)
    .slice(0, 10);
}

interface PostalPinMetadata {
  postOfficeNames: string[];
  block?: string;
  district?: string;
  state?: string;
}

async function fetchIndiaPostPinMetadata(pin: string): Promise<PostalPinMetadata | null> {
  const outcome = await fetchJsonWithOutcome(`https://api.postalpincode.in/pincode/${encodeURIComponent(pin)}`, 2800);
  if (!outcome.ok || !Array.isArray(outcome.data)) return null;
  const entry = outcome.data[0];
  if (!entry || entry.Status !== 'Success' || !Array.isArray(entry.PostOffice) || entry.PostOffice.length === 0) {
    return null;
  }
  const offices = entry.PostOffice;
  const primary = offices[0];
  return {
    postOfficeNames: Array.from(
      new Set<string>(
        offices
          .map((o: any) => String(o?.Name || '').trim())
          .filter(Boolean)
      )
    ).slice(0, 4),
    block: String(primary?.Block || primary?.Taluk || '').trim() || undefined,
    district: String(primary?.District || '').trim() || undefined,
    state: String(primary?.State || '').trim() || undefined
  };
}

/**
 * Pan-India OpenStreetMap + India Post location lookup (throws on total upstream failure).
 */
export async function searchOsmLocationsDetailed(
  rawQuery: string,
  refLat?: number,
  refLng?: number
): Promise<OsmSuggestion[]> {
  const q = rawQuery.trim();
  if (q.length < 2) return [];

  const hasRef = isValidCoordinate(refLat, refLng);
  const cacheKey = hasRef
    ? `${q.toLowerCase()}@${Number(refLat).toFixed(2)},${Number(refLng).toFixed(2)}`
    : `${q.toLowerCase()}@india`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const isPinQuery = /^\d{6}$/.test(q);
  const nomQueryUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=10&countrycodes=in&q=${encodeURIComponent(q)}`;
  const nomPostalUrl = isPinQuery
    ? `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=8&countrycodes=in&postalcode=${encodeURIComponent(q)}`
    : null;
  const photonBias = hasRef ? `&lat=${Number(refLat)}&lon=${Number(refLng)}` : '';
  const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}${photonBias}&limit=10`;

  const [nomRes, nomPostalRes, photonRes, pinMeta] = await Promise.all([
    fetchJsonWithOutcome(nomQueryUrl, 4500),
    nomPostalUrl ? fetchJsonWithOutcome(nomPostalUrl, 4500) : Promise.resolve({ ok: true, data: null }),
    fetchJsonWithOutcome(photonUrl, 4000),
    isPinQuery ? fetchIndiaPostPinMetadata(q) : Promise.resolve(null)
  ]);

  let anyProviderSucceeded = nomRes.ok || (nomPostalUrl !== null && nomPostalRes.ok) || photonRes.ok || Boolean(pinMeta);
  const collected: OsmSuggestion[] = [];

  if (Array.isArray(nomPostalRes.data)) {
    for (const row of nomPostalRes.data) {
      const mapped = mapNominatimItem(row, refLat, refLng);
      if (mapped) collected.push(mapped);
    }
  }

  if (Array.isArray(nomRes.data)) {
    for (const row of nomRes.data) {
      const mapped = mapNominatimItem(row, refLat, refLng);
      if (mapped) collected.push(mapped);
    }
  }

  if (Array.isArray(photonRes.data?.features)) {
    for (const f of photonRes.data.features) {
      const mapped = mapPhotonFeature(f, refLat, refLng);
      if (mapped) collected.push(mapped);
    }
  }

  // Enrich 6-digit Indian PIN code results using India Post metadata (and geocode block/district when OSM lacked coordinates)
  if (isPinQuery && pinMeta) {
    const placeArea = pinMeta.block && pinMeta.block !== 'NA' ? pinMeta.block : pinMeta.postOfficeNames[0] || pinMeta.district || '';
    if (collected.length > 0) {
      for (const item of collected) {
        if (!item.city && placeArea) item.city = placeArea;
        if (!item.district && pinMeta.district) item.district = pinMeta.district;
        if (!item.state && pinMeta.state) item.state = pinMeta.state;
        if (!item.postcode) item.postcode = q;
        if (!item.locality && pinMeta.postOfficeNames[0]) item.locality = pinMeta.postOfficeNames[0];
        if (item.title === q && (placeArea || pinMeta.district)) {
          const areaSummary = [placeArea || pinMeta.postOfficeNames[0], pinMeta.district, pinMeta.state]
            .filter(Boolean)
            .filter((v, idx, arr) => arr.findIndex(x => x!.toLowerCase() === v!.toLowerCase()) === idx)
            .join(', ');
          item.title = `${q} (${placeArea || pinMeta.district})`;
          if (areaSummary) {
            item.subtitle = areaSummary;
            item.display_name = `${areaSummary}, ${q}`;
          }
        }
      }
    } else if (pinMeta.district || pinMeta.state) {
      const fallbackQuery = [placeArea, pinMeta.district, pinMeta.state, 'India'].filter(Boolean).join(', ');
      const pinAreaGeo = await fetchJsonWithOutcome(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=4&countrycodes=in&q=${encodeURIComponent(fallbackQuery)}`,
        4000
      );
      if (pinAreaGeo.ok) anyProviderSucceeded = true;
      if (Array.isArray(pinAreaGeo.data)) {
        for (const row of pinAreaGeo.data) {
          const mapped = mapNominatimItem(row, refLat, refLng, true);
          if (mapped) {
            mapped.postcode = q;
            mapped.city = mapped.city || placeArea || pinMeta.district;
            mapped.district = mapped.district || pinMeta.district;
            mapped.state = mapped.state || pinMeta.state;
            mapped.locality = mapped.locality || pinMeta.postOfficeNames[0];
            mapped.title = `${q} (${placeArea || pinMeta.district})`;
            mapped.subtitle = [pinMeta.postOfficeNames[0], pinMeta.district, pinMeta.state].filter(Boolean).join(', ');
            mapped.display_name = `${mapped.subtitle || mapped.city}, ${q}`;
            collected.push(mapped);
            break;
          }
        }
      }
    }
  }

  // Secondary India-qualified lookup if initial matches are sparse (helps smaller towns/villages)
  if (collected.length < 3 && !/\bindia\b/i.test(q) && !isPinQuery) {
    const nomIndiaUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=8&countrycodes=in&q=${encodeURIComponent(`${q}, India`)}`;
    const nomIndiaRes = await fetchJsonWithOutcome(nomIndiaUrl, 4000);
    if (nomIndiaRes.ok) anyProviderSucceeded = true;
    if (Array.isArray(nomIndiaRes.data)) {
      for (const row of nomIndiaRes.data) {
        const mapped = mapNominatimItem(row, refLat, refLng);
        if (mapped) collected.push(mapped);
      }
    }
  }

  if (!anyProviderSucceeded && collected.length === 0) {
    throw new LocationServiceUnavailableError();
  }

  const ranked = deduplicateAndRank(collected, q);
  if (ranked.length > 0) {
    searchCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: ranked });
  }
  return ranked;
}

/**
 * Pan-India OpenStreetMap geocoding (Nominatim + Photon).
 * Returns empty array on error for legacy callers.
 */
export async function searchOsmLocations(
  rawQuery: string,
  refLat?: number,
  refLng?: number
): Promise<OsmSuggestion[]> {
  try {
    return await searchOsmLocationsDetailed(rawQuery, refLat, refLng);
  } catch {
    return [];
  }
}

/**
 * Reverse-geocodes coordinates anywhere in India using Nominatim (with Photon fallback).
 */
export async function reverseGeocodeOsm(lat: number, lng: number): Promise<ReverseGeocodeResult> {
  const cleanLat = Number(lat.toFixed(6));
  const cleanLng = Number(lng.toFixed(6));

  const cacheKey = `${cleanLat.toFixed(5)},${cleanLng.toFixed(5)}`;
  const cached = reverseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${cleanLat}&lon=${cleanLng}`;
  const nomRes = await fetchJsonWithOutcome(nomUrl, 4500);
  const nomData = nomRes.data;
  if (nomData && (nomData.display_name || nomData.address)) {
    const rawDisplay = String(nomData.display_name || '').trim();
    const parsed = buildCompactAddress(nomData.address, rawDisplay, nomData.name);
    const result: ReverseGeocodeResult = {
      lat: cleanLat,
      lng: cleanLng,
      display_name: rawDisplay || parsed.formatted,
      formatted_address: parsed.formatted,
      house_number: parsed.house_number,
      street: parsed.street,
      landmark: parsed.landmark,
      locality: parsed.locality,
      village: parsed.village,
      city: parsed.city,
      district: parsed.district,
      state: parsed.state,
      postcode: parsed.postcode,
      country: parsed.country,
      source: 'nominatim'
    };
    reverseCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: result });
    return result;
  }

  const photonUrl = `https://photon.komoot.io/reverse?lat=${cleanLat}&lon=${cleanLng}`;
  const photonRes = await fetchJsonWithOutcome(photonUrl, 4000);
  const firstFeature = photonRes.data?.features?.[0];
  if (firstFeature) {
    const mapped = mapPhotonFeature(firstFeature, cleanLat, cleanLng);
    if (mapped) {
      const result: ReverseGeocodeResult = {
        lat: cleanLat,
        lng: cleanLng,
        display_name: mapped.display_name,
        formatted_address: mapped.display_name,
        house_number: mapped.house_number,
        street: mapped.street,
        landmark: mapped.landmark || '',
        locality: mapped.locality,
        village: mapped.village,
        city: mapped.city,
        district: mapped.district,
        state: mapped.state,
        postcode: mapped.postcode,
        country: mapped.country,
        source: 'photon'
      };
      reverseCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: result });
      return result;
    }
  }

  // Never stuff raw coordinates into formatted_address as if they were a complete street address
  return {
    lat: cleanLat,
    lng: cleanLng,
    display_name: '',
    formatted_address: '',
    landmark: '',
    source: 'coordinates',
    network_error: !nomRes.ok && !photonRes.ok
  };
}
