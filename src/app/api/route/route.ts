import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { hasSupabaseEnv } from '@/lib/supabase';
import { haversineDistanceMeters } from '@/lib/orderIntegrity';

export type StreetRouteProvider = 'osm-de' | 'osrm' | 'fallback';

export interface RouteLegPayload {
  distanceMeters: number;
  durationSeconds: number;
}

export interface StreetRouteApiResponse {
  found: boolean;
  provider: StreetRouteProvider;
  coordinates: [number, number][];
  distanceMeters: number;
  durationSeconds: number;
  legs: RouteLegPayload[];
}

interface OsrmRouteApiPayload {
  code?: string;
  routes?: Array<{
    distance?: number;
    duration?: number;
    geometry?: {
      type?: string;
      coordinates?: unknown[];
    };
    legs?: Array<{
      distance?: number;
      duration?: number;
    }>;
  }>;
}

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 90;
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 400;
const FALLBACK_SPEED_MPS = 24 / 3.6; // ~24 km/h promedio urbano

const routeRateBuckets = new Map<string, number[]>();
const routeCache = new Map<
  string,
  { expiresAt: number; payload: StreetRouteApiResponse }
>();

function roundCoord6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function quantizeCoord(value: number): string {
  return (Math.round(value * 5000) / 5000).toFixed(4);
}

function parsePointsParam(raw: string | null): [number, number][] | null {
  if (!raw) return null;
  const parts = raw
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length < 2 || parts.length > 3) {
    return null;
  }

  const parsed: [number, number][] = [];
  for (const segment of parts) {
    const coords = segment.split(',');
    if (coords.length !== 2) return null;
    const lngStr = coords[0].trim();
    const latStr = coords[1].trim();
    if (!lngStr || !latStr) return null;

    const lng = Number(lngStr);
    const lat = Number(latStr);
    if (
      !Number.isFinite(lng) ||
      !Number.isFinite(lat) ||
      lng < -180 ||
      lng > 180 ||
      lat < -90 ||
      lat > 90
    ) {
      return null;
    }
    parsed.push([roundCoord6(lng), roundCoord6(lat)]);
  }

  return parsed;
}

function isRouteRateLimited(key: string): boolean {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  if (routeRateBuckets.size > 500) {
    for (const [k, timestamps] of routeRateBuckets.entries()) {
      const fresh = timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        routeRateBuckets.delete(k);
      } else {
        routeRateBuckets.set(k, fresh);
      }
    }
  }

  const prev = routeRateBuckets.get(key) || [];
  const recent = prev.filter((t) => t > cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    routeRateBuckets.set(key, recent);
    return true;
  }
  recent.push(now);
  routeRateBuckets.set(key, recent);
  return false;
}

function readCachedRoute(cacheKey: string): StreetRouteApiResponse | null {
  const hit = routeCache.get(cacheKey);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    routeCache.delete(cacheKey);
    return null;
  }
  return hit.payload;
}

function writeCachedRoute(
  cacheKey: string,
  payload: StreetRouteApiResponse
): void {
  if (!payload.found) return;
  const now = Date.now();
  if (routeCache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, entry] of routeCache.entries()) {
      if (entry.expiresAt <= now) {
        routeCache.delete(k);
      }
    }
    if (routeCache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = routeCache.keys().next().value;
      if (firstKey) routeCache.delete(firstKey);
    }
  }
  routeCache.set(cacheKey, {
    expiresAt: now + CACHE_TTL_MS,
    payload,
  });
}

async function queryOsrmProvider(
  provider: 'osm-de' | 'osrm',
  baseUrl: string,
  coordStr: string
): Promise<StreetRouteApiResponse | null> {
  try {
    const url = `${baseUrl}/${coordStr}?overview=full&geometries=geojson&steps=false`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'MensajeriaNexaPWA/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(4500),
      cache: 'no-store',
    });

    if (!res.ok) return null;
    const data = (await res.json()) as OsrmRouteApiPayload;
    if (data.code !== 'Ok' || !Array.isArray(data.routes) || !data.routes[0]) {
      return null;
    }

    const best = data.routes[0];
    const rawCoords = best.geometry?.coordinates;
    if (!Array.isArray(rawCoords) || rawCoords.length < 2) {
      return null;
    }

    const coordinates: [number, number][] = [];
    for (const pair of rawCoords) {
      if (
        Array.isArray(pair) &&
        pair.length >= 2 &&
        typeof pair[0] === 'number' &&
        Number.isFinite(pair[0]) &&
        typeof pair[1] === 'number' &&
        Number.isFinite(pair[1])
      ) {
        coordinates.push([roundCoord6(pair[0]), roundCoord6(pair[1])]);
      }
    }

    if (coordinates.length < 2) {
      return null;
    }

    const distanceMeters =
      typeof best.distance === 'number' && Number.isFinite(best.distance)
        ? Math.max(0, Math.round(best.distance))
        : 0;
    const durationSeconds =
      typeof best.duration === 'number' && Number.isFinite(best.duration)
        ? Math.max(0, Math.round(best.duration))
        : Math.max(1, Math.round(distanceMeters / FALLBACK_SPEED_MPS));

    const legs: RouteLegPayload[] = Array.isArray(best.legs)
      ? best.legs.map((leg) => ({
          distanceMeters:
            typeof leg.distance === 'number' && Number.isFinite(leg.distance)
              ? Math.max(0, Math.round(leg.distance))
              : 0,
          durationSeconds:
            typeof leg.duration === 'number' && Number.isFinite(leg.duration)
              ? Math.max(0, Math.round(leg.duration))
              : 0,
        }))
      : [{ distanceMeters, durationSeconds }];

    return {
      found: true,
      provider,
      coordinates,
      distanceMeters,
      durationSeconds,
      legs,
    };
  } catch {
    return null;
  }
}

function buildFallbackRoute(
  points: [number, number][]
): StreetRouteApiResponse {
  const legs: RouteLegPayload[] = [];
  let totalDistance = 0;
  let totalDuration = 0;

  for (let i = 0; i < points.length - 1; i += 1) {
    const [lng1, lat1] = points[i];
    const [lng2, lat2] = points[i + 1];
    const distanceMeters = haversineDistanceMeters(lat1, lng1, lat2, lng2);
    const durationSeconds =
      distanceMeters > 0
        ? Math.max(1, Math.round(distanceMeters / FALLBACK_SPEED_MPS))
        : 0;
    legs.push({ distanceMeters, durationSeconds });
    totalDistance += distanceMeters;
    totalDuration += durationSeconds;
  }

  return {
    found: false,
    provider: 'fallback',
    coordinates: points,
    distanceMeters: totalDistance,
    durationSeconds: totalDuration,
    legs,
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const parsedPoints = parsePointsParam(searchParams.get('points'));

  if (!parsedPoints) {
    return NextResponse.json(
      { error: 'Parámetro points inválido. Usa 2 o 3 pares lng,lat.' },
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

    rateKey = `user:${userData.user.id}`;
  }

  if (isRouteRateLimited(rateKey)) {
    return NextResponse.json(
      { error: 'Demasiadas consultas de ruta. Espera unos segundos.' },
      { status: 429 }
    );
  }

  const cacheKey = parsedPoints
    .map(([lng, lat]) => `${quantizeCoord(lng)},${quantizeCoord(lat)}`)
    .join(';');

  const cached = readCachedRoute(cacheKey);
  if (cached) {
    return NextResponse.json(cached);
  }

  const coordStr = parsedPoints
    .map(([lng, lat]) => `${lng},${lat}`)
    .join(';');

  const osmDeResult = await queryOsrmProvider(
    'osm-de',
    'https://routing.openstreetmap.de/routed-car/route/v1/driving',
    coordStr
  );
  if (osmDeResult) {
    writeCachedRoute(cacheKey, osmDeResult);
    return NextResponse.json(osmDeResult);
  }

  const osrmOrgResult = await queryOsrmProvider(
    'osrm',
    'https://router.project-osrm.org/route/v1/driving',
    coordStr
  );
  if (osrmOrgResult) {
    writeCachedRoute(cacheKey, osrmOrgResult);
    return NextResponse.json(osrmOrgResult);
  }

  return NextResponse.json(buildFallbackRoute(parsedPoints));
}
