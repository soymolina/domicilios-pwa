import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { hasSupabaseEnv } from '@/lib/supabase';
import { haversineDistanceKm } from '@/lib/geo';
import {
  buildFormattedColombianQuery,
  buildOverpassStreetRegex,
  extractNeighborhoodHint,
  formatStreetComponent,
  isWithinValleduparBounds,
  parseColombianAddress,
  VALLEDUPAR_BBOX,
  VALLEDUPAR_CENTER,
  type ParsedColombianAddress,
} from '@/lib/colombianAddress';

export type ForwardGeocodePrecision =
  | 'exact'
  | 'intersection'
  | 'street'
  | 'approximate';

export type ForwardGeocodeSource =
  | 'here'
  | 'google'
  | 'overpass'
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

interface OverpassElement {
  type: 'node' | 'way';
  id: number;
  lat?: number;
  lon?: number;
  tags?: { name?: string };
  geometry?: Array<{ lat: number; lon: number }>;
}

const OVERPASS_ENDPOINTS = [
  { url: 'https://overpass-api.de/api/interpreter', timeoutMs: 4500 },
  { url: 'https://overpass.kumi.systems/api/interpreter', timeoutMs: 4000 },
];

async function runOverpassQuery(ql: string): Promise<OverpassElement[] | null> {
  const body = new URLSearchParams({ data: ql }).toString();
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(endpoint.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'MensajeriaNexa/1.0 (Valledupar Dispatch)',
          Accept: 'application/json',
        },
        body,
        signal: AbortSignal.timeout(endpoint.timeoutMs),
        cache: 'no-store',
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { elements?: OverpassElement[] };
      if (Array.isArray(json.elements)) {
        return json.elements;
      }
    } catch {
      // Try mirror endpoint
    }
  }
  return null;
}

function getStreetMidpoint(ways: OverpassElement[]): { lat: number; lng: number } | null {
  const pts: Array<{ lat: number; lon: number }> = [];
  for (const way of ways) {
    for (const pt of way.geometry || []) {
      if (isWithinValleduparBounds(pt.lat, pt.lon)) {
        pts.push(pt);
      }
    }
  }
  if (pts.length === 0) return null;
  const mid = pts[Math.floor(pts.length / 2)];
  return { lat: roundCoord(mid.lat), lng: roundCoord(mid.lon) };
}

async function resolveOverpassIntersectionPair(
  primaryRegexStr: string,
  secondaryRegexStr: string,
  matchedLabel: string,
  precisionOnMatch: ForwardGeocodePrecision
): Promise<{
  match: ForwardGeocodeResponse | null;
  primaryWaysCount: number;
  primaryMidpoint: { lat: number; lng: number } | null;
}> {
  const bbox = `${VALLEDUPAR_BBOX.south},${VALLEDUPAR_BBOX.west},${VALLEDUPAR_BBOX.north},${VALLEDUPAR_BBOX.east}`;
  const ql = `
[out:json][timeout:6];
(
  way["highway"]["name"~"${primaryRegexStr}",i](${bbox});
)->.w1;
(
  way["highway"]["name"~"${secondaryRegexStr}",i](${bbox});
)->.w2;
node(w.w1)(w.w2)->.inter;
.inter out body;
.w1 out geom;
.w2 out geom;
`.trim();

  const elements = await runOverpassQuery(ql);
  if (!elements) {
    return { match: null, primaryWaysCount: 0, primaryMidpoint: null };
  }

  const rePrimary = new RegExp(primaryRegexStr, 'i');
  const reSecondary = new RegExp(secondaryRegexStr, 'i');

  const sharedNodes = elements.filter(
    (el): el is OverpassElement & { lat: number; lon: number } =>
      el.type === 'node' &&
      typeof el.lat === 'number' &&
      typeof el.lon === 'number' &&
      isWithinValleduparBounds(el.lat, el.lon)
  );

  const w1Ways: OverpassElement[] = [];
  const w2Ways: OverpassElement[] = [];
  for (const el of elements) {
    if (el.type !== 'way') continue;
    const name = el.tags?.name || '';
    if (rePrimary.test(name)) {
      w1Ways.push(el);
    }
    if (reSecondary.test(name)) {
      w2Ways.push(el);
    }
  }

  const primaryMidpoint = getStreetMidpoint(w1Ways);

  if (sharedNodes.length > 0) {
    const anchor = sharedNodes[0];
    const cluster = sharedNodes.filter(
      (n) => haversineDistanceKm(anchor.lat, anchor.lon, n.lat, n.lon) <= 0.15
    );
    const avgLat =
      cluster.reduce((sum, n) => sum + n.lat, 0) / cluster.length;
    const avgLon =
      cluster.reduce((sum, n) => sum + n.lon, 0) / cluster.length;

    return {
      match: {
        found: true,
        lat: roundCoord(avgLat),
        lng: roundCoord(avgLon),
        precision: precisionOnMatch,
        source: 'overpass',
        matchedLabel,
      },
      primaryWaysCount: w1Ways.length,
      primaryMidpoint,
    };
  }

  if (w1Ways.length > 0 && w2Ways.length > 0) {
    let minKm = Infinity;
    let bestPt: { lat: number; lng: number } | null = null;

    for (const w1 of w1Ways) {
      for (const p1 of w1.geometry || []) {
        if (!isWithinValleduparBounds(p1.lat, p1.lon)) continue;
        for (const w2 of w2Ways) {
          for (const p2 of w2.geometry || []) {
            if (!isWithinValleduparBounds(p2.lat, p2.lon)) continue;
            const dKm = haversineDistanceKm(p1.lat, p1.lon, p2.lat, p2.lon);
            if (dKm < minKm) {
              minKm = dKm;
              bestPt = {
                lat: (p1.lat + p2.lat) / 2,
                lng: (p1.lon + p2.lon) / 2,
              };
            }
          }
        }
      }
    }

    if (bestPt && minKm <= 0.25) {
      return {
        match: {
          found: true,
          lat: roundCoord(bestPt.lat),
          lng: roundCoord(bestPt.lng),
          precision: precisionOnMatch,
          source: 'overpass',
          matchedLabel,
        },
        primaryWaysCount: w1Ways.length,
        primaryMidpoint,
      };
    }
  }

  return {
    match: null,
    primaryWaysCount: w1Ways.length,
    primaryMidpoint,
  };
}

async function geocodeWithOverpass(parsed: ParsedColombianAddress): Promise<{
  match: ForwardGeocodeResponse | null;
  fallbackStreetMidpoint: { lat: number; lng: number; label: string } | null;
}> {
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

  const rePrimary = buildOverpassStreetRegex(
    [parsed.primaryKind],
    parsed.primaryNumber,
    parsed.primaryLetter,
    parsed.primaryBis
  );
  const reSecondary = buildOverpassStreetRegex(
    parsed.secondaryKinds,
    parsed.secondaryNumber,
    parsed.secondaryLetter,
    parsed.secondaryBis
  );

  const exactRes = await resolveOverpassIntersectionPair(
    rePrimary,
    reSecondary,
    `${primaryLabel} con ${secondaryLabel}`,
    'intersection'
  );

  if (exactRes.match) {
    return { match: exactRes.match, fallbackStreetMidpoint: null };
  }

  let fallbackMid = exactRes.primaryMidpoint
    ? { ...exactRes.primaryMidpoint, label: primaryLabel }
    : null;

  // Si tenía letra en la vía principal (ej. Calle 7A) y no apareció en OSM, probar sin letra (Calle 7)
  if (exactRes.primaryWaysCount === 0 && parsed.primaryLetter) {
    const basePrimaryLabel = formatStreetComponent(
      parsed.primaryKind,
      parsed.primaryNumber,
      '',
      parsed.primaryBis
    );
    const rePrimaryNoLetter = buildOverpassStreetRegex(
      [parsed.primaryKind],
      parsed.primaryNumber,
      '',
      parsed.primaryBis
    );
    const relaxedRes = await resolveOverpassIntersectionPair(
      rePrimaryNoLetter,
      reSecondary,
      `${basePrimaryLabel} con ${secondaryLabel} (aprox.)`,
      'approximate'
    );
    if (relaxedRes.match) {
      return { match: relaxedRes.match, fallbackStreetMidpoint: null };
    }
    if (!fallbackMid && relaxedRes.primaryMidpoint) {
      fallbackMid = { ...relaxedRes.primaryMidpoint, label: basePrimaryLabel };
    }
  }

  // También si tenía letra en la vía secundaria (ej. Carrera 9A) y no hubo match, probar sin letra
  if (parsed.secondaryLetter) {
    const baseSecondaryLabel = formatStreetComponent(
      parsed.secondaryKinds[0],
      parsed.secondaryNumber,
      '',
      parsed.secondaryBis
    );
    const reSecondaryNoLetter = buildOverpassStreetRegex(
      parsed.secondaryKinds,
      parsed.secondaryNumber,
      '',
      parsed.secondaryBis
    );
    const relaxedSecRes = await resolveOverpassIntersectionPair(
      rePrimary,
      reSecondaryNoLetter,
      `${primaryLabel} con ${baseSecondaryLabel} (aprox.)`,
      'approximate'
    );
    if (relaxedSecRes.match) {
      return { match: relaxedSecRes.match, fallbackStreetMidpoint: null };
    }
  }

  return { match: null, fallbackStreetMidpoint: fallbackMid };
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
    const rows = (await res.json()) as Array<{
      lat?: string;
      lon?: string;
      display_name?: string;
      class?: string;
      type?: string;
      addresstype?: string;
    }>;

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
          : row.addresstype === 'road'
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

  // Tier 2: Cruce exacto colombiano vía Overpass (OpenStreetMap Valledupar)
  let fallbackStreetMidpoint: { lat: number; lng: number; label: string } | null =
    null;
  if (parsed) {
    const overpassRes = await geocodeWithOverpass(parsed);
    if (overpassRes.match) {
      writeCachedGeocode(normalizedKey, overpassRes.match);
      return NextResponse.json(overpassRes.match);
    }
    fallbackStreetMidpoint = overpassRes.fallbackStreetMidpoint;
  }

  // Tier 3: Nominatim + Photon acotados a Valledupar
  if (parsed) {
    const variants = buildFormattedColombianQuery(parsed);
    for (const candidate of variants.slice(0, 2)) {
      const hit = await queryNominatimAndPhoton(`${candidate}, Valledupar, Cesar`);
      if (hit) {
        writeCachedGeocode(normalizedKey, hit);
        return NextResponse.json(hit);
      }
    }
  }

  const rawHit = await queryNominatimAndPhoton(`${rawQuery}, Valledupar, Cesar`);
  if (rawHit) {
    writeCachedGeocode(normalizedKey, rawHit);
    return NextResponse.json(rawHit);
  }

  const areaHint = parsed?.extraArea || extractNeighborhoodHint(rawQuery);
  if (areaHint && areaHint.toLowerCase() !== rawQuery.toLowerCase()) {
    const hintHit = await queryNominatimAndPhoton(`${areaHint}, Valledupar, Cesar`);
    if (hintHit) {
      const approx: ForwardGeocodeResponse = {
        ...hintHit,
        precision: 'approximate',
      };
      writeCachedGeocode(normalizedKey, approx);
      return NextResponse.json(approx);
    }
  }

  if (fallbackStreetMidpoint) {
    const streetOnly: ForwardGeocodeResponse = {
      found: true,
      lat: fallbackStreetMidpoint.lat,
      lng: fallbackStreetMidpoint.lng,
      precision: 'street',
      source: 'overpass',
      matchedLabel: fallbackStreetMidpoint.label,
    };
    writeCachedGeocode(normalizedKey, streetOnly);
    return NextResponse.json(streetOnly);
  }

  return NextResponse.json({ found: false } satisfies ForwardGeocodeResponse);
}
