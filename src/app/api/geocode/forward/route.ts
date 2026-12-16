import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { hasSupabaseEnv } from '@/lib/supabase';
import { haversineDistanceKm } from '@/lib/geo';
import {
  extractNeighborhoodHint,
  formatStreetComponent,
  isWithinValleduparBounds,
  parseColombianAddress,
  VALLEDUPAR_BBOX,
  VALLEDUPAR_CENTER,
  type ParsedColombianAddress,
} from '@/lib/colombianAddress';
import {
  geocodeValleduparLocal,
  matchLocalValleduparPlace,
} from '@/lib/valleduparGeocoder';

export type ForwardGeocodePrecision =
  | 'exact'
  | 'intersection'
  | 'street'
  | 'approximate';

export type ForwardGeocodeSource =
  | 'here'
  | 'google'
  | 'valledupar_grid'
  | 'nominatim'
  | 'photon';

export interface ForwardGeocodeResponse {
  found: boolean;
  lat?: number;
  lng?: number;
  precision?: ForwardGeocodePrecision;
  source?: ForwardGeocodeSource;
  matchedLabel?: string;
}

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 60;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

const forwardRateBuckets = new Map<string, number[]>();
const geocodeCache = new Map<
  string,
  { expiresAt: number; payload: ForwardGeocodeResponse }
>();

function roundCoord(val: number): number {
  return Math.round(val * 100000) / 100000;
}

function isForwardRateLimited(key: string): boolean {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  if (forwardRateBuckets.size > 500) {
    for (const [k, timestamps] of forwardRateBuckets.entries()) {
      const fresh = timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        forwardRateBuckets.delete(k);
      } else {
        forwardRateBuckets.set(k, fresh);
      }
    }
  }

  const prev = forwardRateBuckets.get(key) || [];
  const recent = prev.filter((t) => t > cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    forwardRateBuckets.set(key, recent);
    return true;
  }
  recent.push(now);
  forwardRateBuckets.set(key, recent);
  return false;
}

function readCachedGeocode(cacheKey: string): ForwardGeocodeResponse | null {
  const hit = geocodeCache.get(cacheKey);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    geocodeCache.delete(cacheKey);
    return null;
  }
  return hit.payload;
}

function writeCachedGeocode(
  cacheKey: string,
  payload: ForwardGeocodeResponse
): void {
  if (!payload.found) return;
  const now = Date.now();
  if (geocodeCache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, v] of geocodeCache.entries()) {
      if (v.expiresAt <= now) {
        geocodeCache.delete(k);
      }
    }
    if (geocodeCache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = geocodeCache.keys().next().value;
      if (firstKey) geocodeCache.delete(firstKey);
    }
  }
  geocodeCache.set(cacheKey, {
    expiresAt: now + CACHE_TTL_MS,
    payload,
  });
}

async function geocodeWithHere(
  query: string,
  apiKey: string
): Promise<ForwardGeocodeResponse | null> {
  try {
    const url = `https://geocode.search.hereapi.com/v1/geocode?q=${encodeURIComponent(
      `${query}, Valledupar, Cesar, Colombia`
    )}&in=circle:${VALLEDUPAR_CENTER.lat},${VALLEDUPAR_CENTER.lng};r=22000&limit=3&lang=es&apiKey=${encodeURIComponent(
      apiKey
    )}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(3500),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      items?: Array<{
        title?: string;
        resultType?: string;
        position?: { lat?: number; lng?: number };
      }>;
    };
    const items = data.items || [];
    for (const item of items) {
      const lat = Number(item.position?.lat);
      const lng = Number(item.position?.lng);
      if (!isWithinValleduparBounds(lat, lng)) continue;
      const precision: ForwardGeocodePrecision =
        item.resultType === 'houseNumber' || item.resultType === 'place'
          ? 'exact'
          : item.resultType === 'intersection'
          ? 'intersection'
          : item.resultType === 'street'
          ? 'street'
          : 'approximate';
      return {
        found: true,
        lat: roundCoord(lat),
        lng: roundCoord(lng),
        precision,
        source: 'here',
        matchedLabel: item.title || query,
      };
    }
  } catch {
    // Fall back to next tier
  }
  return null;
}

async function geocodeWithGoogle(
  query: string,
  apiKey: string
): Promise<ForwardGeocodeResponse | null> {
  try {
    const bounds = `${VALLEDUPAR_BBOX.south},${VALLEDUPAR_BBOX.west}|${VALLEDUPAR_BBOX.north},${VALLEDUPAR_BBOX.east}`;
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
      `${query}, Valledupar, Cesar, Colombia`
    )}&components=country:CO&bounds=${encodeURIComponent(
      bounds
    )}&language=es&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(3500),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      status?: string;
      results?: Array<{
        formatted_address?: string;
        geometry?: {
          location?: { lat?: number; lng?: number };
          location_type?: string;
        };
      }>;
    };
    if (data.status !== 'OK') return null;
    for (const result of data.results || []) {
      const lat = Number(result.geometry?.location?.lat);
      const lng = Number(result.geometry?.location?.lng);
      if (!isWithinValleduparBounds(lat, lng)) continue;
      const locType = result.geometry?.location_type;
      const precision: ForwardGeocodePrecision =
        locType === 'APPROXIMATE' ? 'approximate' : 'exact';
      return {
        found: true,
        lat: roundCoord(lat),
        lng: roundCoord(lng),
        precision,
        source: 'google',
        matchedLabel: result.formatted_address || query,
      };
    }
  } catch {
    // Fall back to next tier
  }
  return null;
}

interface NominatimGeoRow {
  lat?: string;
  lon?: string;
  name?: string;
  display_name?: string;
  class?: string;
  type?: string;
  addresstype?: string;
  geojson?: {
    type?: string;
    coordinates?: unknown;
  };
}

const GENERIC_PLACE_TYPES = new Set([
  'city',
  'municipality',
  'county',
  'state',
  'country',
  'administrative',
  'region',
]);

async function fetchNominatimStreetCoords(
  streetLabel: string
): Promise<Array<{ lat: number; lng: number }>> {
  try {
    const viewbox = `${VALLEDUPAR_BBOX.west},${VALLEDUPAR_BBOX.north},${VALLEDUPAR_BBOX.east},${VALLEDUPAR_BBOX.south}`;
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=co&viewbox=${encodeURIComponent(
      viewbox
    )}&bounded=1&polygon_geojson=1&limit=30&accept-language=es&q=${encodeURIComponent(
      `${streetLabel}, Valledupar, Cesar`
    )}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'MensajeriaNexa/1.0 (Valledupar Dispatch)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(4000),
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as NominatimGeoRow[];
    const pts: Array<{ lat: number; lng: number }> = [];

    for (const row of rows) {
      if (row.class !== 'highway') continue;
      const g = row.geojson;
      if (!g || !g.coordinates) continue;
      if (g.type === 'LineString' && Array.isArray(g.coordinates)) {
        for (const pair of g.coordinates) {
          if (!Array.isArray(pair) || pair.length < 2) continue;
          const lng = Number(pair[0]);
          const lat = Number(pair[1]);
          if (isWithinValleduparBounds(lat, lng)) {
            pts.push({ lat, lng });
          }
        }
      } else if (g.type === 'MultiLineString' && Array.isArray(g.coordinates)) {
        for (const line of g.coordinates) {
          if (!Array.isArray(line)) continue;
          for (const pair of line) {
            if (!Array.isArray(pair) || pair.length < 2) continue;
            const lng = Number(pair[0]);
            const lat = Number(pair[1]);
            if (isWithinValleduparBounds(lat, lng)) {
              pts.push({ lat, lng });
            }
          }
        }
      }
    }
    return pts;
  } catch {
    return [];
  }
}

async function resolveNominatimIntersection(
  parsed: ParsedColombianAddress
): Promise<ForwardGeocodeResponse | null> {
  const primaryLabel = formatStreetComponent(
    parsed.primaryKind,
    parsed.primaryNumber,
    parsed.primaryLetter,
    parsed.primaryBis
  );
  const secondaryLabel = formatStreetComponent(
    parsed.secondaryKinds[0],
    parsed.secondaryNumber,
    parsed.secondaryLetter,
    parsed.secondaryBis
  );

  const [p1List, p2List] = await Promise.all([
    fetchNominatimStreetCoords(primaryLabel),
    fetchNominatimStreetCoords(secondaryLabel),
  ]);

  if (p1List.length === 0 || p2List.length === 0) {
    return null;
  }

  let bestDistKm = Infinity;
  let bestPt: { lat: number; lng: number } | null = null;

  for (const a of p1List) {
    for (const b of p2List) {
      const d = haversineDistanceKm(a.lat, a.lng, b.lat, b.lng);
      if (d < bestDistKm) {
        bestDistKm = d;
        bestPt = a;
      }
    }
  }

  if (!bestPt || bestDistKm > 0.2) {
    return null;
  }

  return {
    found: true,
    lat: roundCoord(bestPt.lat),
    lng: roundCoord(bestPt.lng),
    precision: bestDistKm <= 0.03 ? 'intersection' : 'approximate',
    source: 'nominatim',
    matchedLabel: `${primaryLabel} con ${secondaryLabel}`,
  };
}

async function queryNominatim(
  searchText: string
): Promise<ForwardGeocodeResponse | null> {
  try {
    const viewbox = `${VALLEDUPAR_BBOX.west},${VALLEDUPAR_BBOX.north},${VALLEDUPAR_BBOX.east},${VALLEDUPAR_BBOX.south}`;
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=co&viewbox=${encodeURIComponent(
      viewbox
    )}&bounded=1&addressdetails=1&limit=5&accept-language=es&q=${encodeURIComponent(
      searchText
    )}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'MensajeriaNexa/1.0 (Valledupar Dispatch)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(3500),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as NominatimGeoRow[];

    for (const row of rows) {
      const lat = Number(row.lat);
      const lng = Number(row.lon);
      if (!isWithinValleduparBounds(lat, lng)) continue;
      if (
        (row.addresstype && GENERIC_PLACE_TYPES.has(row.addresstype)) ||
        (row.class === 'boundary' && row.type === 'administrative')
      ) {
        continue;
      }

      const precision: ForwardGeocodePrecision =
        row.addresstype === 'house' ||
        row.addresstype === 'building' ||
        row.addresstype === 'amenity' ||
        row.addresstype === 'shop'
          ? 'exact'
          : row.addresstype === 'road' || row.class === 'highway'
          ? 'street'
          : 'approximate';

      return {
        found: true,
        lat: roundCoord(lat),
        lng: roundCoord(lng),
        precision,
        source: 'nominatim',
        matchedLabel: row.display_name?.split(',').slice(0, 2).join(', '),
      };
    }
  } catch {
    // Ignore transient Nominatim errors
  }
  return null;
}

async function queryPhoton(
  searchText: string
): Promise<ForwardGeocodeResponse | null> {
  try {
    const bbox = `${VALLEDUPAR_BBOX.west},${VALLEDUPAR_BBOX.south},${VALLEDUPAR_BBOX.east},${VALLEDUPAR_BBOX.north}`;
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(
      searchText
    )}&lat=${VALLEDUPAR_CENTER.lat}&lon=${
      VALLEDUPAR_CENTER.lng
    }&bbox=${encodeURIComponent(bbox)}&limit=5&lang=es`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'MensajeriaNexa/1.0 (Valledupar Dispatch)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(3000),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          name?: string;
          street?: string;
          housenumber?: string;
          osm_value?: string;
          type?: string;
        };
      }>;
    };

    for (const feature of data.features || []) {
      const coords = feature.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;
      const lng = Number(coords[0]);
      const lat = Number(coords[1]);
      if (!isWithinValleduparBounds(lat, lng)) continue;

      const props = feature.properties || {};
      const osmVal = (props.osm_value || props.type || '').toLowerCase();
      if (GENERIC_PLACE_TYPES.has(osmVal)) continue;

      const precision: ForwardGeocodePrecision = props.housenumber
        ? 'exact'
        : props.street
        ? 'street'
        : 'approximate';

      const label =
        props.name ||
        (props.street
          ? `${props.street}${props.housenumber ? ` # ${props.housenumber}` : ''}`
          : undefined);

      return {
        found: true,
        lat: roundCoord(lat),
        lng: roundCoord(lng),
        precision,
        source: 'photon',
        matchedLabel: label,
      };
    }
  } catch {
    // Ignore transient Photon errors
  }
  return null;
}

async function queryNominatimAndPhoton(
  searchText: string
): Promise<ForwardGeocodeResponse | null> {
  const [nomRes, phoRes] = await Promise.all([
    queryNominatim(searchText),
    queryPhoton(searchText),
  ]);
  return nomRes ?? phoRes;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawQuery = (searchParams.get('q') || '').trim();

  if (rawQuery.length < 3 || rawQuery.length > 180) {
    return NextResponse.json(
      { error: 'La dirección debe tener entre 3 y 180 caracteres.' },
      { status: 400 }
    );
  }

  let rateKey = `ip:${
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'demo-local'
  }`;

  if (hasSupabaseEnv) {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || '';
    const supabaseAnonKey =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || '';

    if (!supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json(
        { error: 'Supabase no está configurado en el servidor.' },
        { status: 500 }
      );
    }

    const authHeader = request.headers.get('authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return NextResponse.json(
        { error: 'Sesión no autorizada.' },
        { status: 401 }
      );
    }

    const authedClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userErr } =
      await authedClient.auth.getUser(token);
    if (userErr || !userData.user) {
      return NextResponse.json(
        { error: 'Tu sesión expiró. Vuelve a iniciar sesión.' },
        { status: 401 }
      );
    }

    const { data: callerProfile, error: callerErr } = await authedClient
      .from('profiles')
      .select('is_active')
      .eq('id', userData.user.id)
      .maybeSingle();

    if (callerErr || !callerProfile || callerProfile.is_active === false) {
      return NextResponse.json(
        { error: 'Cuenta no autorizada o suspendida.' },
        { status: 403 }
      );
    }

    rateKey = userData.user.id;
  }

  if (isForwardRateLimited(rateKey)) {
    return NextResponse.json(
      {
        error:
          'Demasiadas consultas de ubicación. Intenta nuevamente en unos segundos.',
      },
      { status: 429 }
    );
  }

  const normalizedKey = rawQuery.replace(/\s+/g, ' ').toLowerCase();
  const cached = readCachedGeocode(normalizedKey);
  if (cached) {
    return NextResponse.json(cached);
  }

  const parsed = parseColombianAddress(rawQuery);

  // Tier 1: Opcional HERE o Google Geocoding si hay API key configurada
  const hereKey = process.env.HERE_API_KEY?.trim();
  if (hereKey) {
    const hereHit = await geocodeWithHere(rawQuery, hereKey);
    if (hereHit) {
      writeCachedGeocode(normalizedKey, hereHit);
      return NextResponse.json(hereHit);
    }
  }

  const googleKey = process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (googleKey) {
    const googleHit = await geocodeWithGoogle(rawQuery, googleKey);
    if (googleHit) {
      writeCachedGeocode(normalizedKey, googleHit);
      return NextResponse.json(googleHit);
    }
  }

  // Tier 2: Índice local instantáneo de calles, cruces y lugares de Valledupar
  const localHit = geocodeValleduparLocal(rawQuery);
  if (
    localHit &&
    (localHit.precision === 'exact' ||
      localHit.precision === 'intersection' ||
      (localHit.precision === 'approximate' &&
        localHit.matchedLabel.includes(' con ')))
  ) {
    const payload: ForwardGeocodeResponse = {
      found: true,
      lat: localHit.lat,
      lng: localHit.lng,
      precision: localHit.precision,
      source: 'valledupar_grid',
      matchedLabel: localHit.matchedLabel,
    };
    writeCachedGeocode(normalizedKey, payload);
    return NextResponse.json(payload);
  }

  // Tier 3: Intersección de geometrías reales vía Nominatim si es calle periférica nueva
  if (parsed) {
    const nomInter = await resolveNominatimIntersection(parsed);
    if (nomInter) {
      writeCachedGeocode(normalizedKey, nomInter);
      return NextResponse.json(nomInter);
    }
  }

  // Tier 4: Lugares/barrios locales + Nominatim/Photon acotados a Valledupar
  const rawHit = await queryNominatimAndPhoton(`${rawQuery}, Valledupar, Cesar`);
  if (rawHit) {
    // Si la dirección tenía cruce (#), no marcar un match genérico de vía como "exact"
    const safePrecision: ForwardGeocodePrecision =
      parsed && (rawHit.precision === 'exact' || rawHit.precision === 'intersection')
        ? 'street'
        : rawHit.precision || 'approximate';

    const payload: ForwardGeocodeResponse = {
      ...rawHit,
      precision: safePrecision,
    };
    writeCachedGeocode(normalizedKey, payload);
    return NextResponse.json(payload);
  }

  const areaHint = parsed?.extraArea || extractNeighborhoodHint(rawQuery);
  if (areaHint) {
    const localPlace = matchLocalValleduparPlace(areaHint);
    if (localPlace) {
      const approxLocal: ForwardGeocodeResponse = {
        found: true,
        lat: localPlace.lat,
        lng: localPlace.lng,
        precision: 'approximate',
        source: 'valledupar_grid',
        matchedLabel: localPlace.name,
      };
      writeCachedGeocode(normalizedKey, approxLocal);
      return NextResponse.json(approxLocal);
    }

    if (areaHint.toLowerCase() !== rawQuery.toLowerCase()) {
      const hintHit = await queryNominatimAndPhoton(
        `${areaHint}, Valledupar, Cesar`
      );
      if (hintHit) {
        const approx: ForwardGeocodeResponse = {
          ...hintHit,
          precision: 'approximate',
        };
        writeCachedGeocode(normalizedKey, approx);
        return NextResponse.json(approx);
      }
    }
  }

  if (localHit) {
    const payload: ForwardGeocodeResponse = {
      found: true,
      lat: localHit.lat,
      lng: localHit.lng,
      precision: localHit.precision,
      source: 'valledupar_grid',
      matchedLabel: localHit.matchedLabel,
    };
    writeCachedGeocode(normalizedKey, payload);
    return NextResponse.json(payload);
  }

  return NextResponse.json({ found: false } satisfies ForwardGeocodeResponse);
}
