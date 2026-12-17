'use client';

import { getCurrentAccessToken } from '@/lib/dataService';
import { haversineDistanceMeters } from '@/lib/orderIntegrity';

export type StreetRouteProvider = 'osm-de' | 'osrm' | 'fallback';

export interface RouteLegSummary {
  distanceMeters: number;
  durationSeconds: number;
}

export interface StreetRouteSummary {
  distanceMeters: number;
  durationSeconds: number;
  isStreetRoute: boolean;
}

export interface StreetRouteData {
  coordinates: [number, number][];
  distanceMeters: number;
  durationSeconds: number;
  legs: RouteLegSummary[];
  isStreetRoute: boolean;
  provider: StreetRouteProvider;
}

const CLIENT_CACHE_TTL_MS = 3 * 60 * 1000;
const CLIENT_MAX_CACHE_ENTRIES = 120;
const FALLBACK_SPEED_MPS = 24 / 3.6;

const clientRouteCache = new Map<
  string,
  { expiresAt: number; data: StreetRouteData }
>();

function quantizeCoord(value: number): string {
  return (Math.round(value * 5000) / 5000).toFixed(4);
}

function buildFallbackStreetRoute(
  waypoints: [number, number][]
): StreetRouteData {
  const legs: RouteLegSummary[] = [];
  let distanceMeters = 0;
  let durationSeconds = 0;

  for (let i = 0; i < waypoints.length - 1; i += 1) {
    const [lng1, lat1] = waypoints[i];
    const [lng2, lat2] = waypoints[i + 1];
    const segDist = haversineDistanceMeters(lat1, lng1, lat2, lng2);
    const segDur =
      segDist > 0 ? Math.max(1, Math.round(segDist / FALLBACK_SPEED_MPS)) : 0;
    legs.push({ distanceMeters: segDist, durationSeconds: segDur });
    distanceMeters += segDist;
    durationSeconds += segDur;
  }

  return {
    coordinates: waypoints,
    distanceMeters,
    durationSeconds,
    legs,
    isStreetRoute: false,
    provider: 'fallback',
  };
}

function writeClientCache(cacheKey: string, data: StreetRouteData): void {
  if (!data.isStreetRoute) return;
  const now = Date.now();
  if (clientRouteCache.size >= CLIENT_MAX_CACHE_ENTRIES) {
    for (const [k, v] of clientRouteCache.entries()) {
      if (v.expiresAt <= now) {
        clientRouteCache.delete(k);
      }
    }
    if (clientRouteCache.size >= CLIENT_MAX_CACHE_ENTRIES) {
      const firstKey = clientRouteCache.keys().next().value;
      if (firstKey) clientRouteCache.delete(firstKey);
    }
  }
  clientRouteCache.set(cacheKey, {
    expiresAt: now + CLIENT_CACHE_TTL_MS,
    data,
  });
}

export async function fetchStreetRoute(
  waypoints: [number, number][],
  signal?: AbortSignal
): Promise<StreetRouteData> {
  if (waypoints.length < 2) {
    return {
      coordinates: waypoints,
      distanceMeters: 0,
      durationSeconds: 0,
      legs: [],
      isStreetRoute: false,
      provider: 'fallback',
    };
  }

  const cacheKey = waypoints
    .map(([lng, lat]) => `${quantizeCoord(lng)},${quantizeCoord(lat)}`)
    .join(';');

  const cached = clientRouteCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  if (cached) {
    clientRouteCache.delete(cacheKey);
  }

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  try {
    const token = await getCurrentAccessToken();
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const pointsParam = waypoints
      .map(([lng, lat]) => `${lng},${lat}`)
      .join(';');

    const res = await fetch(
      `/api/route?points=${encodeURIComponent(pointsParam)}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal,
      }
    );

    if (!res.ok) {
      return buildFallbackStreetRoute(waypoints);
    }

    const payload = (await res.json()) as {
      found?: boolean;
      provider?: StreetRouteProvider;
      coordinates?: [number, number][];
      distanceMeters?: number;
      durationSeconds?: number;
      legs?: RouteLegSummary[];
    };

    const coords =
      Array.isArray(payload.coordinates) && payload.coordinates.length >= 2
        ? payload.coordinates
        : waypoints;
    const distanceMeters =
      typeof payload.distanceMeters === 'number' &&
      Number.isFinite(payload.distanceMeters)
        ? Math.max(0, Math.round(payload.distanceMeters))
        : buildFallbackStreetRoute(waypoints).distanceMeters;
    const durationSeconds =
      typeof payload.durationSeconds === 'number' &&
      Number.isFinite(payload.durationSeconds)
        ? Math.max(0, Math.round(payload.durationSeconds))
        : Math.max(1, Math.round(distanceMeters / FALLBACK_SPEED_MPS));
    const legs = Array.isArray(payload.legs) ? payload.legs : [];
    const isStreetRoute = Boolean(payload.found && coords.length >= 2);
    const provider: StreetRouteProvider =
      payload.provider === 'osm-de' || payload.provider === 'osrm'
        ? payload.provider
        : 'fallback';

    const result: StreetRouteData = {
      coordinates: coords,
      distanceMeters,
      durationSeconds,
      legs,
      isStreetRoute,
      provider,
    };

    writeClientCache(cacheKey, result);
    return result;
  } catch (err) {
    if (
      signal?.aborted ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      throw err;
    }
    return buildFallbackStreetRoute(waypoints);
  }
}

export function formatRouteDistance(meters: number): string {
  const safe = Math.max(0, Math.round(meters));
  if (safe < 1000) {
    return `${safe} m`;
  }
  return `${(safe / 1000).toFixed(1)} km`;
}

export function formatRouteEta(durationSeconds: number): string {
  const mins = Math.max(1, Math.round(durationSeconds / 60));
  return `~${mins} min`;
}
