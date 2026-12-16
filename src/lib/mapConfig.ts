'use client';

import { setWorkerUrl, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import type { Order } from '@/types/database';
import { getTodayColombiaDateKey, toColombiaDateKey } from '@/lib/format';

export type MapTheme = 'day' | 'night';
export type HeatmapRange = '2h' | 'today' | '7d' | 'all';

export const MAP_THEME_STORAGE_KEY = 'nexa_admin_map_theme';
export const HEATMAP_SOURCE_ID = 'nexa-demand-source';
export const HEATMAP_LAYER_ID = 'nexa-demand-heatmap';

export const MAP_STYLES: Record<MapTheme, string> = {
  day: 'https://tiles.openfreemap.org/styles/liberty',
  night: 'https://tiles.openfreemap.org/styles/fiord',
};

let workerInitialized = false;

export function ensureMapLibreWorker(): void {
  if (typeof window === 'undefined' || workerInitialized) return;
  workerInitialized = true;
  setWorkerUrl(
    new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).toString()
  );
}

export function readStoredMapTheme(): MapTheme {
  if (typeof window === 'undefined') return 'day';
  try {
    return window.localStorage.getItem(MAP_THEME_STORAGE_KEY) === 'night'
      ? 'night'
      : 'day';
  } catch {
    return 'day';
  }
}

export function writeStoredMapTheme(theme: MapTheme): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MAP_THEME_STORAGE_KEY, theme);
  } catch {
    // Ignorar errores de almacenamiento local
  }
}

export function filterOrdersForHeatmap(
  orders: Order[],
  range: HeatmapRange
): Order[] {
  const nowMs = Date.now();
  const todayKey = getTodayColombiaDateKey();

  return orders.filter((order) => {
    if (order.status === 'cancelled') return false;
    if (
      typeof order.pickup_lat !== 'number' ||
      !Number.isFinite(order.pickup_lat) ||
      typeof order.pickup_lng !== 'number' ||
      !Number.isFinite(order.pickup_lng)
    ) {
      return false;
    }

    if (range === 'all') return true;
    const createdMs = new Date(order.created_at).getTime();
    if (!Number.isFinite(createdMs)) return false;

    if (range === '2h') {
      return createdMs >= nowMs - 2 * 3_600_000;
    }
    if (range === 'today') {
      return toColombiaDateKey(order.created_at) === todayKey;
    }
    return createdMs >= nowMs - 7 * 86_400_000;
  });
}

export function buildDemandHeatmapGeoJSON(
  orders: Order[],
  range: HeatmapRange
) {
  const matched = filterOrdersForHeatmap(orders, range);
  return {
    type: 'FeatureCollection' as const,
    features: matched.map((ord) => ({
      type: 'Feature' as const,
      properties: {
        weight: ord.status === 'pending' ? 1.4 : 1.0,
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [ord.pickup_lng as number, ord.pickup_lat as number],
      },
    })),
  };
}

export function syncHeatmapLayer(
  map: MapLibreMap,
  orders: Order[],
  visible: boolean,
  range: HeatmapRange,
  forceStyleReady = false
): void {
  if (!forceStyleReady && !map.isStyleLoaded()) return;

  const data = buildDemandHeatmapGeoJSON(orders, range);
  const visibility = visible ? 'visible' : 'none';
  const existingSource = map.getSource(HEATMAP_SOURCE_ID) as
    | GeoJSONSource
    | undefined;

  if (existingSource) {
    existingSource.setData(data);
    if (map.getLayer(HEATMAP_LAYER_ID)) {
      map.setLayoutProperty(HEATMAP_LAYER_ID, 'visibility', visibility);
    }
    return;
  }

  if (!visible && data.features.length === 0) {
    return;
  }

  map.addSource(HEATMAP_SOURCE_ID, {
    type: 'geojson',
    data,
  });

  map.addLayer({
    id: HEATMAP_LAYER_ID,
    type: 'heatmap',
    source: HEATMAP_SOURCE_ID,
    maxzoom: 18,
    layout: {
      visibility,
    },
    paint: {
      'heatmap-weight': ['coalesce', ['get', 'weight'], 1],
      'heatmap-intensity': [
        'interpolate',
        ['linear'],
        ['zoom'],
        11,
        1.1,
        15,
        2.2,
      ],
      'heatmap-color': [
        'interpolate',
        ['linear'],
        ['heatmap-density'],
        0,
        'rgba(5, 150, 105, 0)',
        0.2,
        'rgba(34, 197, 94, 0.55)',
        0.45,
        'rgba(250, 204, 21, 0.78)',
        0.72,
        'rgba(249, 115, 22, 0.88)',
        1,
        'rgba(220, 38, 38, 0.94)',
      ],
      'heatmap-radius': [
        'interpolate',
        ['linear'],
        ['zoom'],
        11,
        22,
        14,
        36,
        17,
        52,
      ],
      'heatmap-opacity': 0.8,
    },
  });
}
