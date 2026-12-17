'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  Popup,
  type GeoJSONSource,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Flame,
  LocateFixed,
  Minus,
  Moon,
  Plus,
  Sun,
} from 'lucide-react';
import type { Order, Profile } from '@/types/database';
import { DEFAULT_CITY_CENTER } from '@/lib/geo';
import { formatCOP } from '@/lib/format';
import {
  ensureMapLibreWorker,
  MAP_STYLES,
  type MapTheme,
  readStoredMapTheme,
  syncHeatmapLayer,
  writeStoredMapTheme,
} from '@/lib/mapConfig';
import type { LivePosition } from '@/lib/nativeBridge';
import { haversineDistanceMeters } from '@/lib/orderIntegrity';
import {
  fetchStreetRoute,
  type StreetRouteData,
  type StreetRouteSummary,
} from '@/lib/streetRouting';

ensureMapLibreWorker();

const DRIVER_ROUTE_SOURCE_ID = 'nexa-driver-route-source';
const DRIVER_ROUTE_HALO_LAYER_ID = 'nexa-driver-route-halo';
const DRIVER_ROUTE_CASING_LAYER_ID = 'nexa-driver-route-casing';
const DRIVER_ROUTE_CORE_LAYER_ID = 'nexa-driver-route-core';
const DRIVER_ROUTE_FALLBACK_LAYER_ID = 'nexa-driver-route-fallback';
const DRIVER_ROUTE_ARROWS_LAYER_ID = 'nexa-driver-route-arrows';
const ROUTE_CHEVRON_ICON_ID = 'nexa-route-chevron';

export type DriverRouteStage = 'preview' | 'to_pickup' | 'to_delivery';

interface DriverLiveMapProps {
  driver: Profile;
  livePosition: LivePosition | null;
  focusOrder: Order | null;
  routeStage?: DriverRouteStage;
  pendingOrders: Order[];
  allOrders: Order[];
  bottomPaddingPx?: number;
  controlsBottomPx?: number;
  hideControls?: boolean;
  onRouteSummaryChange?: (summary: StreetRouteSummary | null) => void;
}

function createSvgIcon(
  paths: string[],
  size = 16,
  strokeWidth = 2.2
): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(strokeWidth));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function createSelfGpsElement(isSimulated: boolean): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.style.position = 'relative';
  wrapper.style.width = '38px';
  wrapper.style.height = '38px';
  wrapper.style.display = 'flex';
  wrapper.style.alignItems = 'center';
  wrapper.style.justifyContent = 'center';
  wrapper.title = isSimulated
    ? 'Tu ubicación (simulada)'
    : 'Tu ubicación GPS en vivo';

  const pulse = document.createElement('div');
  pulse.className = 'nexa-gps-pulse';
  pulse.style.position = 'absolute';
  pulse.style.width = '36px';
  pulse.style.height = '36px';
  pulse.style.borderRadius = '9999px';
  pulse.style.background = isSimulated
    ? 'rgba(217, 119, 6, 0.35)'
    : 'rgba(5, 150, 105, 0.35)';

  const core = document.createElement('div');
  core.style.position = 'relative';
  core.style.width = '28px';
  core.style.height = '28px';
  core.style.borderRadius = '9999px';
  core.style.background = isSimulated ? '#D97706' : '#059669';
  core.style.border = '3px solid #FFFFFF';
  core.style.color = '#FFFFFF';
  core.style.display = 'flex';
  core.style.alignItems = 'center';
  core.style.justifyContent = 'center';
  core.style.boxShadow = '0 4px 12px rgba(15, 23, 42, 0.45)';
  core.appendChild(createSvgIcon(['M3 11l19-9-9 19-2-8-8-2z'], 14, 2.4));

  wrapper.appendChild(pulse);
  wrapper.appendChild(core);
  return wrapper;
}

function createOrderPinElement(kind: 'pickup' | 'delivery'): HTMLDivElement {
  const el = document.createElement('div');
  el.style.width = '36px';
  el.style.height = '36px';
  el.style.borderRadius = '9999px';
  el.style.background = kind === 'pickup' ? '#0F172A' : '#059669';
  el.style.border = '3px solid #FFFFFF';
  el.style.color = '#FFFFFF';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.boxShadow = '0 4px 12px rgba(15, 23, 42, 0.42)';
  el.style.cursor = 'pointer';

  if (kind === 'pickup') {
    el.appendChild(
      createSvgIcon(
        [
          'M3 9l1-5h16l1 5',
          'M5 21V12',
          'M19 21V12',
          'M3 9a2 2 0 0 0 4 0',
          'M7 9a2 2 0 0 0 4 0',
          'M11 9a2 2 0 0 0 4 0',
          'M15 9a2 2 0 0 0 4 0',
          'M3 21h18',
        ],
        16,
        2.1
      )
    );
  } else {
    el.appendChild(
      createSvgIcon(
        [
          'M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z',
          'M12 10a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
        ],
        16,
        2.2
      )
    );
  }
  return el;
}

function createPendingFeePill(label: string): HTMLDivElement {
  const el = document.createElement('div');
  el.style.padding = '4px 9px';
  el.style.borderRadius = '9999px';
  el.style.fontSize = '11px';
  el.style.background = '#0F172A';
  el.style.border = '2px solid #FFFFFF';
  el.style.color = '#FFFFFF';
  el.style.fontWeight = '900';
  el.style.boxShadow = '0 3px 10px rgba(15, 23, 42, 0.35)';
  el.style.cursor = 'pointer';
  el.textContent = label;
  return el;
}

function ensureRouteChevronImage(map: MapLibreMap): void {
  if (typeof document === 'undefined') return;
  try {
    if (map.hasImage(ROUTE_CHEVRON_ICON_ID)) return;
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 16, 16);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(5, 3);
    ctx.lineTo(11, 8);
    ctx.lineTo(5, 13);
    ctx.stroke();
    const imageData = ctx.getImageData(0, 0, 16, 16);
    map.addImage(
      ROUTE_CHEVRON_ICON_ID,
      {
        width: imageData.width,
        height: imageData.height,
        data: imageData.data,
      },
      { pixelRatio: 2 }
    );
  } catch {
    // Ignorar errores transitorios si el canvas o estilo aún no está listo
  }
}

function computeWaypointsForOrder(
  focusOrder: Order | null,
  driverPos: { lat: number; lng: number } | null,
  routeStage: DriverRouteStage
): [number, number][] {
  if (!focusOrder) return [];

  const hasDriver = Boolean(
    driverPos &&
      Number.isFinite(driverPos.lat) &&
      Number.isFinite(driverPos.lng)
  );
  const hasPickup =
    typeof focusOrder.pickup_lat === 'number' &&
    Number.isFinite(focusOrder.pickup_lat) &&
    typeof focusOrder.pickup_lng === 'number' &&
    Number.isFinite(focusOrder.pickup_lng);
  const hasDelivery =
    typeof focusOrder.delivery_lat === 'number' &&
    Number.isFinite(focusOrder.delivery_lat) &&
    typeof focusOrder.delivery_lng === 'number' &&
    Number.isFinite(focusOrder.delivery_lng);

  const waypoints: [number, number][] = [];
  if (routeStage === 'to_pickup') {
    if (hasDriver && hasPickup && driverPos) {
      waypoints.push([driverPos.lng, driverPos.lat]);
      waypoints.push([
        focusOrder.pickup_lng as number,
        focusOrder.pickup_lat as number,
      ]);
    }
  } else if (routeStage === 'to_delivery') {
    if (hasDriver && hasDelivery && driverPos) {
      waypoints.push([driverPos.lng, driverPos.lat]);
      waypoints.push([
        focusOrder.delivery_lng as number,
        focusOrder.delivery_lat as number,
      ]);
    }
  } else if (hasPickup && hasDelivery) {
    if (hasDriver && driverPos) {
      waypoints.push([driverPos.lng, driverPos.lat]);
    }
    waypoints.push([
      focusOrder.pickup_lng as number,
      focusOrder.pickup_lat as number,
    ]);
    waypoints.push([
      focusOrder.delivery_lng as number,
      focusOrder.delivery_lat as number,
    ]);
  }
  return waypoints;
}

function syncDriverRouteLayer(
  map: MapLibreMap,
  focusOrder: Order | null,
  driverPos: { lat: number; lng: number } | null,
  routeStage: DriverRouteStage,
  streetRouteData: StreetRouteData | null,
  isNight: boolean,
  forceStyleReady = false
): void {
  if (!forceStyleReady && !map.isStyleLoaded()) return;

  const fallbackCoords = computeWaypointsForOrder(
    focusOrder,
    driverPos,
    routeStage
  );

  const hasValidStreet = Boolean(
    streetRouteData &&
      streetRouteData.isStreetRoute &&
      Array.isArray(streetRouteData.coordinates) &&
      streetRouteData.coordinates.length >= 2
  );
  const coordinates = hasValidStreet
    ? (streetRouteData as StreetRouteData).coordinates
    : fallbackCoords;
  const hasCoords = coordinates.length >= 2;
  const isStreetRoute = hasCoords && hasValidStreet;
  const isPreview = routeStage === 'preview';

  const haloColor = isNight
    ? 'rgba(56, 189, 248, 0.24)'
    : 'rgba(37, 99, 235, 0.22)';
  const casingColor = isNight ? '#0F172A' : '#FFFFFF';
  const coreColor = isNight
    ? isPreview
      ? '#60A5FA'
      : '#38BDF8'
    : isPreview
      ? '#1D4ED8'
      : '#2563EB';
  const coreWidth = isPreview ? 5 : 5.5;

  ensureRouteChevronImage(map);

  const data = {
    type: 'FeatureCollection' as const,
    features: hasCoords
      ? [
          {
            type: 'Feature' as const,
            properties: {},
            geometry: {
              type: 'LineString' as const,
              coordinates,
            },
          },
        ]
      : [],
  };

  const existing = map.getSource(DRIVER_ROUTE_SOURCE_ID) as
    | GeoJSONSource
    | undefined;
  if (existing) {
    existing.setData(data);

    const anyVis = hasCoords ? 'visible' : 'none';
    const streetVis = isStreetRoute ? 'visible' : 'none';
    const directVis = hasCoords && !isStreetRoute ? 'visible' : 'none';

    if (map.getLayer(DRIVER_ROUTE_HALO_LAYER_ID)) {
      map.setLayoutProperty(DRIVER_ROUTE_HALO_LAYER_ID, 'visibility', anyVis);
      map.setPaintProperty(
        DRIVER_ROUTE_HALO_LAYER_ID,
        'line-color',
        haloColor
      );
    }
    if (map.getLayer(DRIVER_ROUTE_CASING_LAYER_ID)) {
      map.setLayoutProperty(DRIVER_ROUTE_CASING_LAYER_ID, 'visibility', anyVis);
      map.setPaintProperty(
        DRIVER_ROUTE_CASING_LAYER_ID,
        'line-color',
        casingColor
      );
    }
    if (map.getLayer(DRIVER_ROUTE_CORE_LAYER_ID)) {
      map.setLayoutProperty(
        DRIVER_ROUTE_CORE_LAYER_ID,
        'visibility',
        streetVis
      );
      map.setPaintProperty(
        DRIVER_ROUTE_CORE_LAYER_ID,
        'line-color',
        coreColor
      );
      map.setPaintProperty(
        DRIVER_ROUTE_CORE_LAYER_ID,
        'line-width',
        coreWidth
      );
    }
    if (map.getLayer(DRIVER_ROUTE_FALLBACK_LAYER_ID)) {
      map.setLayoutProperty(
        DRIVER_ROUTE_FALLBACK_LAYER_ID,
        'visibility',
        directVis
      );
      map.setPaintProperty(
        DRIVER_ROUTE_FALLBACK_LAYER_ID,
        'line-color',
        coreColor
      );
    }
    if (map.getLayer(DRIVER_ROUTE_ARROWS_LAYER_ID)) {
      map.setLayoutProperty(
        DRIVER_ROUTE_ARROWS_LAYER_ID,
        'visibility',
        streetVis
      );
    }
    return;
  }

  if (!hasCoords) return;

  map.addSource(DRIVER_ROUTE_SOURCE_ID, {
    type: 'geojson',
    data,
  });

  map.addLayer({
    id: DRIVER_ROUTE_HALO_LAYER_ID,
    type: 'line',
    source: DRIVER_ROUTE_SOURCE_ID,
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
      visibility: hasCoords ? 'visible' : 'none',
    },
    paint: {
      'line-color': haloColor,
      'line-width': 13,
      'line-blur': 2,
    },
  });

  map.addLayer({
    id: DRIVER_ROUTE_CASING_LAYER_ID,
    type: 'line',
    source: DRIVER_ROUTE_SOURCE_ID,
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
      visibility: hasCoords ? 'visible' : 'none',
    },
    paint: {
      'line-color': casingColor,
      'line-width': 9,
    },
  });

  map.addLayer({
    id: DRIVER_ROUTE_CORE_LAYER_ID,
    type: 'line',
    source: DRIVER_ROUTE_SOURCE_ID,
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
      visibility: isStreetRoute ? 'visible' : 'none',
    },
    paint: {
      'line-color': coreColor,
      'line-width': coreWidth,
    },
  });

  map.addLayer({
    id: DRIVER_ROUTE_FALLBACK_LAYER_ID,
    type: 'line',
    source: DRIVER_ROUTE_SOURCE_ID,
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
      visibility: !isStreetRoute ? 'visible' : 'none',
    },
    paint: {
      'line-color': coreColor,
      'line-width': 4,
      'line-opacity': 0.75,
      'line-dasharray': [2, 1.6],
    },
  });

  map.addLayer({
    id: DRIVER_ROUTE_ARROWS_LAYER_ID,
    type: 'symbol',
    source: DRIVER_ROUTE_SOURCE_ID,
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': 58,
      'icon-image': ROUTE_CHEVRON_ICON_ID,
      'icon-size': 0.72,
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'icon-rotation-alignment': 'map',
      visibility: isStreetRoute ? 'visible' : 'none',
    },
  });
}

function computeFocusFitPadding(
  containerHeight: number,
  bottomPaddingPx: number
): { top: number; left: number; right: number; bottom: number } {
  const safeHeight = Math.max(320, containerHeight);
  const topPadding = 76;
  const maxBottom = Math.max(100, safeHeight - 105 - topPadding);
  const safeBottom = Math.max(
    80,
    Math.min(Math.round(bottomPaddingPx) + 12, maxBottom)
  );
  return {
    top: topPadding,
    left: 28,
    right: 28,
    bottom: safeBottom,
  };
}

export default function DriverLiveMap({
  driver,
  livePosition,
  focusOrder,
  routeStage = 'preview',
  pendingOrders,
  allOrders,
  bottomPaddingPx = 140,
  controlsBottomPx = 148,
  hideControls = false,
  onRouteSummaryChange,
}: DriverLiveMapProps) {
  const [mapTheme, setMapTheme] = useState<MapTheme>(() => readStoredMapTheme());
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [following, setFollowing] = useState(true);
  const [activeStreetRoute, setActiveStreetRoute] = useState<{
    orderId: string;
    stage: DriverRouteStage;
    targetKey: string;
    data: StreetRouteData;
  } | null>(null);

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const selfMarkerRef = useRef<Marker | null>(null);
  const orderMarkersRef = useRef<Marker[]>([]);
  const appliedThemeRef = useRef<MapTheme>(mapTheme);
  const styleReadyRef = useRef(false);
  const lastFittedKeyRef = useRef<string | null>(null);
  const routeAbortRef = useRef<AbortController | null>(null);
  const routeFetchMetaRef = useRef<{
    orderId: string;
    stage: DriverRouteStage;
    targetKey: string;
    originLat: number;
    originLng: number;
    fetchedAtMs: number;
  } | null>(null);

  const mapThemeRef = useRef(mapTheme);
  const showHeatmapRef = useRef(showHeatmap);
  const focusOrderRef = useRef(focusOrder);
  const routeStageRef = useRef<DriverRouteStage>(routeStage);
  const allOrdersRef = useRef(allOrders);
  const followingRef = useRef(following);
  const onRouteSummaryChangeRef = useRef(onRouteSummaryChange);

  const currentCenter = useMemo(() => {
    if (livePosition) {
      return {
        lat: livePosition.lat,
        lng: livePosition.lng,
        simulated: livePosition.simulated,
      };
    }
    if (
      typeof driver.last_lat === 'number' &&
      Number.isFinite(driver.last_lat) &&
      typeof driver.last_lng === 'number' &&
      Number.isFinite(driver.last_lng)
    ) {
      return {
        lat: driver.last_lat,
        lng: driver.last_lng,
        simulated: false,
      };
    }
    return {
      lat: DEFAULT_CITY_CENTER.lat,
      lng: DEFAULT_CITY_CENTER.lng,
      simulated: true,
    };
  }, [livePosition, driver.last_lat, driver.last_lng]);

  const currentCenterRef = useRef(currentCenter);
  const initialCenterRef = useRef(currentCenter);

  const focusOrderId = focusOrder?.id ?? null;
  const focusTargetKey = focusOrder
    ? `${focusOrder.pickup_lat ?? ''},${focusOrder.pickup_lng ?? ''}|${
        focusOrder.delivery_lat ?? ''
      },${focusOrder.delivery_lng ?? ''}`
    : '';

  const matchingStreetRoute = useMemo(() => {
    if (
      !focusOrderId ||
      !activeStreetRoute ||
      activeStreetRoute.orderId !== focusOrderId ||
      activeStreetRoute.stage !== routeStage ||
      activeStreetRoute.targetKey !== focusTargetKey
    ) {
      return null;
    }
    return activeStreetRoute.data;
  }, [activeStreetRoute, focusOrderId, routeStage, focusTargetKey]);

  const matchingStreetRouteRef = useRef<StreetRouteData | null>(
    matchingStreetRoute
  );

  useEffect(() => {
    mapThemeRef.current = mapTheme;
  }, [mapTheme]);
  useEffect(() => {
    showHeatmapRef.current = showHeatmap;
  }, [showHeatmap]);
  useEffect(() => {
    focusOrderRef.current = focusOrder;
  }, [focusOrder]);
  useEffect(() => {
    routeStageRef.current = routeStage;
  }, [routeStage]);
  useEffect(() => {
    allOrdersRef.current = allOrders;
  }, [allOrders]);
  useEffect(() => {
    followingRef.current = following;
  }, [following]);
  useEffect(() => {
    currentCenterRef.current = currentCenter;
  }, [currentCenter]);
  useEffect(() => {
    matchingStreetRouteRef.current = matchingStreetRoute;
  }, [matchingStreetRoute]);
  useEffect(() => {
    onRouteSummaryChangeRef.current = onRouteSummaryChange;
  }, [onRouteSummaryChange]);

  useEffect(() => {
    return () => {
      routeAbortRef.current?.abort();
      routeAbortRef.current = null;
      routeFetchMetaRef.current = null;
    };
  }, []);

  useEffect(() => {
    onRouteSummaryChangeRef.current?.(
      matchingStreetRoute
        ? {
            distanceMeters: matchingStreetRoute.distanceMeters,
            durationSeconds: matchingStreetRoute.durationSeconds,
            isStreetRoute: matchingStreetRoute.isStreetRoute,
          }
        : null
    );
  }, [matchingStreetRoute]);

  // Consulta de ruta real por calles según pedido, etapa y avance GPS del domiciliario
  useEffect(() => {
    if (!focusOrder || !focusOrderId) {
      routeAbortRef.current?.abort();
      routeAbortRef.current = null;
      routeFetchMetaRef.current = null;
      return;
    }

    const waypoints = computeWaypointsForOrder(
      focusOrder,
      currentCenter,
      routeStage
    );
    if (waypoints.length < 2) {
      routeAbortRef.current?.abort();
      routeAbortRef.current = null;
      routeFetchMetaRef.current = null;
      return;
    }

    const prevMeta = routeFetchMetaRef.current;
    const isSameLeg = Boolean(
      prevMeta &&
        prevMeta.orderId === focusOrderId &&
        prevMeta.stage === routeStage &&
        prevMeta.targetKey === focusTargetKey
    );

    if (isSameLeg && prevMeta) {
      const movedMeters = haversineDistanceMeters(
        prevMeta.originLat,
        prevMeta.originLng,
        currentCenter.lat,
        currentCenter.lng
      );
      const elapsedMs = Date.now() - prevMeta.fetchedAtMs;
      if (movedMeters < 35 || elapsedMs < 4000) {
        return;
      }
    }

    routeAbortRef.current?.abort();
    const controller = new AbortController();
    routeAbortRef.current = controller;
    routeFetchMetaRef.current = {
      orderId: focusOrderId,
      stage: routeStage,
      targetKey: focusTargetKey,
      originLat: currentCenter.lat,
      originLng: currentCenter.lng,
      fetchedAtMs: Date.now(),
    };

    void fetchStreetRoute(waypoints, controller.signal)
      .then((routeData) => {
        if (controller.signal.aborted) return;
        setActiveStreetRoute({
          orderId: focusOrderId,
          stage: routeStage,
          targetKey: focusTargetKey,
          data: routeData,
        });
      })
      .catch(() => {
        // Ignorar abortos o fallos transitorios (el mapa mantiene fallback directo)
      });
  }, [
    focusOrder,
    focusOrderId,
    focusTargetKey,
    routeStage,
    currentCenter,
  ]);

  // Inicialización única del mapa MapLibre GL
  useEffect(() => {
    const el = containerRef.current;
    const wrapper = wrapperRef.current;
    if (!el || mapRef.current) return;

    const map = new MapLibreMap({
      container: el,
      style: MAP_STYLES[mapThemeRef.current],
      center: [initialCenterRef.current.lng, initialCenterRef.current.lat],
      zoom: 15,
      attributionControl: { compact: true },
    });

    appliedThemeRef.current = mapThemeRef.current;

    map.on('dragstart', () => {
      setFollowing(false);
    });

    map.on('style.load', () => {
      styleReadyRef.current = true;
      try {
        syncHeatmapLayer(
          map,
          allOrdersRef.current,
          showHeatmapRef.current,
          '7d',
          true
        );
        syncDriverRouteLayer(
          map,
          focusOrderRef.current,
          currentCenterRef.current,
          routeStageRef.current,
          matchingStreetRouteRef.current,
          mapThemeRef.current === 'night',
          true
        );
      } catch {
        // Ignorar errores transitorios mientras finaliza la carga del estilo
      }
    });

    mapRef.current = map;
    const resizeTimer = window.setTimeout(() => {
      map.resize();
    }, 150);

    let observer: ResizeObserver | null = null;
    if (wrapper && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        map.resize();
      });
      observer.observe(wrapper);
    }

    return () => {
      styleReadyRef.current = false;
      window.clearTimeout(resizeTimer);
      observer?.disconnect();
      selfMarkerRef.current?.remove();
      selfMarkerRef.current = null;
      orderMarkersRef.current.forEach((m) => m.remove());
      orderMarkersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Cambio de estilo Día / Noche
  useEffect(() => {
    writeStoredMapTheme(mapTheme);
    const map = mapRef.current;
    if (!map || appliedThemeRef.current === mapTheme) return;
    appliedThemeRef.current = mapTheme;
    styleReadyRef.current = false;
    map.setStyle(MAP_STYLES[mapTheme], { diff: false });
  }, [mapTheme]);

  const hasFocusOrder = Boolean(focusOrder);

  // Posición en vivo del repartidor + seguimiento suave de cámara cuando no hay ruta enfocada
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!selfMarkerRef.current) {
      const markerEl = createSelfGpsElement(currentCenter.simulated);
      selfMarkerRef.current = new Marker({
        element: markerEl,
        anchor: 'center',
      })
        .setLngLat([currentCenter.lng, currentCenter.lat])
        .addTo(map);
    } else {
      selfMarkerRef.current.setLngLat([currentCenter.lng, currentCenter.lat]);
    }

    if (followingRef.current && !hasFocusOrder) {
      const containerHeight = wrapperRef.current?.clientHeight || 760;
      const safeBottom = Math.max(
        80,
        Math.min(
          Math.round(bottomPaddingPx),
          Math.max(100, containerHeight - 200)
        )
      );
      map.easeTo({
        center: [currentCenter.lng, currentCenter.lat],
        zoom: Math.max(map.getZoom(), 15),
        padding: { top: 64, left: 0, right: 0, bottom: safeBottom },
        duration: 700,
      });
    }
  }, [
    currentCenter.lat,
    currentCenter.lng,
    currentCenter.simulated,
    bottomPaddingPx,
    hasFocusOrder,
  ]);

  // Pines de pedido enfocado / disponibles + ruta + capa de calor
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    orderMarkersRef.current.forEach((m) => m.remove());
    orderMarkersRef.current = [];

    if (focusOrder) {
      if (
        routeStage !== 'to_delivery' &&
        typeof focusOrder.pickup_lat === 'number' &&
        Number.isFinite(focusOrder.pickup_lat) &&
        typeof focusOrder.pickup_lng === 'number' &&
        Number.isFinite(focusOrder.pickup_lng)
      ) {
        const pickupPin = createOrderPinElement('pickup');
        const m = new Marker({ element: pickupPin, anchor: 'center' })
          .setLngLat([focusOrder.pickup_lng, focusOrder.pickup_lat])
          .setPopup(
            new Popup({ offset: 18, closeButton: false }).setText(
              `Recogida: ${focusOrder.pickup_address}`
            )
          )
          .addTo(map);
        orderMarkersRef.current.push(m);
      }

      if (
        routeStage !== 'to_pickup' &&
        typeof focusOrder.delivery_lat === 'number' &&
        Number.isFinite(focusOrder.delivery_lat) &&
        typeof focusOrder.delivery_lng === 'number' &&
        Number.isFinite(focusOrder.delivery_lng)
      ) {
        const deliveryPin = createOrderPinElement('delivery');
        const m = new Marker({ element: deliveryPin, anchor: 'center' })
          .setLngLat([focusOrder.delivery_lng, focusOrder.delivery_lat])
          .setPopup(
            new Popup({ offset: 18, closeButton: false }).setText(
              `Entrega: ${focusOrder.delivery_address}`
            )
          )
          .addTo(map);
        orderMarkersRef.current.push(m);
      }
    } else {
      pendingOrders.forEach((ord) => {
        if (
          typeof ord.pickup_lat === 'number' &&
          Number.isFinite(ord.pickup_lat) &&
          typeof ord.pickup_lng === 'number' &&
          Number.isFinite(ord.pickup_lng)
        ) {
          const pillEl = createPendingFeePill(formatCOP(ord.delivery_fee));
          const m = new Marker({ element: pillEl, anchor: 'center' })
            .setLngLat([ord.pickup_lng, ord.pickup_lat])
            .setPopup(
              new Popup({ offset: 16, closeButton: false }).setText(
                `${ord.order_code} · ${ord.pickup_address}`
              )
            )
            .addTo(map);
          orderMarkersRef.current.push(m);
        }
      });
    }

    try {
      syncDriverRouteLayer(
        map,
        focusOrder,
        currentCenter,
        routeStage,
        matchingStreetRoute,
        mapTheme === 'night',
        styleReadyRef.current
      );
      syncHeatmapLayer(
        map,
        allOrders,
        showHeatmap,
        '7d',
        styleReadyRef.current
      );
    } catch {
      // Se sincronizará automáticamente al disparar style.load
    }

    // Encuadre automático de la ruta encima de la hoja inferior cuando cambia focusOrder, etapa, trazado o bottomPaddingPx
    const paddedBucket = Math.round(bottomPaddingPx / 8) * 8;
    const fitKey = focusOrder
      ? `${focusOrder.id}:${routeStage}:${
          matchingStreetRoute?.isStreetRoute ? 'road' : 'direct'
        }:${paddedBucket}`
      : null;
    if (!focusOrder) {
      lastFittedKeyRef.current = null;
    } else if (fitKey !== lastFittedKeyRef.current) {
      lastFittedKeyRef.current = fitKey;
      const bounds = new LngLatBounds();
      let pointCount = 0;

      if (
        Number.isFinite(currentCenter.lat) &&
        Number.isFinite(currentCenter.lng)
      ) {
        bounds.extend([currentCenter.lng, currentCenter.lat]);
        pointCount += 1;
      }
      if (
        routeStage !== 'to_delivery' &&
        typeof focusOrder.pickup_lat === 'number' &&
        Number.isFinite(focusOrder.pickup_lat) &&
        typeof focusOrder.pickup_lng === 'number' &&
        Number.isFinite(focusOrder.pickup_lng)
      ) {
        bounds.extend([focusOrder.pickup_lng, focusOrder.pickup_lat]);
        pointCount += 1;
      }
      if (
        routeStage !== 'to_pickup' &&
        typeof focusOrder.delivery_lat === 'number' &&
        Number.isFinite(focusOrder.delivery_lat) &&
        typeof focusOrder.delivery_lng === 'number' &&
        Number.isFinite(focusOrder.delivery_lng)
      ) {
        bounds.extend([focusOrder.delivery_lng, focusOrder.delivery_lat]);
        pointCount += 1;
      }

      if (
        pointCount >= 2 &&
        matchingStreetRoute?.isStreetRoute &&
        matchingStreetRoute.coordinates.length >= 2
      ) {
        for (const [lng, lat] of matchingStreetRoute.coordinates) {
          bounds.extend([lng, lat]);
        }
      }

      if (pointCount >= 2) {
        const containerHeight = wrapperRef.current?.clientHeight || 760;
        try {
          map.fitBounds(bounds, {
            padding: computeFocusFitPadding(containerHeight, bottomPaddingPx),
            absolutePadding: true,
            linear: true,
            maxZoom: 16.2,
            duration: 500,
          });
        } catch {
          // Evitar fallo si el contenedor todavía está midiendo
        }
      }
    }
  }, [
    focusOrder,
    routeStage,
    matchingStreetRoute,
    pendingOrders,
    allOrders,
    showHeatmap,
    mapTheme,
    bottomPaddingPx,
    currentCenter,
  ]);

  const handleRecenter = () => {
    setFollowing(true);
    const map = mapRef.current;
    if (!map) return;

    const containerHeight = wrapperRef.current?.clientHeight || 760;

    if (focusOrder) {
      const bounds = new LngLatBounds();
      let points = 0;
      bounds.extend([currentCenter.lng, currentCenter.lat]);
      points += 1;
      if (
        routeStage !== 'to_delivery' &&
        typeof focusOrder.pickup_lat === 'number' &&
        typeof focusOrder.pickup_lng === 'number'
      ) {
        bounds.extend([focusOrder.pickup_lng, focusOrder.pickup_lat]);
        points += 1;
      }
      if (
        routeStage !== 'to_pickup' &&
        typeof focusOrder.delivery_lat === 'number' &&
        typeof focusOrder.delivery_lng === 'number'
      ) {
        bounds.extend([focusOrder.delivery_lng, focusOrder.delivery_lat]);
        points += 1;
      }
      if (
        points >= 2 &&
        matchingStreetRoute?.isStreetRoute &&
        matchingStreetRoute.coordinates.length >= 2
      ) {
        for (const [lng, lat] of matchingStreetRoute.coordinates) {
          bounds.extend([lng, lat]);
        }
      }
      if (points >= 2) {
        map.fitBounds(bounds, {
          padding: computeFocusFitPadding(containerHeight, bottomPaddingPx),
          absolutePadding: true,
          linear: true,
          maxZoom: 16.2,
          duration: 500,
        });
        return;
      }
    }

    const safeBottom = Math.max(
      80,
      Math.min(
        Math.round(bottomPaddingPx),
        Math.max(100, containerHeight - 200)
      )
    );
    map.flyTo({
      center: [currentCenter.lng, currentCenter.lat],
      zoom: 15.5,
      padding: { top: 64, left: 0, right: 0, bottom: safeBottom },
      duration: 600,
    });
  };

  return (
    <div
      ref={wrapperRef}
      className={`relative h-full w-full overflow-hidden ${
        mapTheme === 'night' ? 'bg-[#334155]' : 'bg-[#f8f4f0]'
      }`}
    >
      {/* Contenedor dedicado para MapLibre: className estática */}
      <div
        ref={containerRef}
        className="w-full h-full"
        aria-label="Mapa en tiempo real del repartidor"
      />

      {/* Leyenda del mapa de calor (arriba a la izquierda bajo el botón flotante de menú) */}
      {showHeatmap && !hideControls && (
        <div className="pointer-events-none absolute top-[68px] left-3 z-20 flex items-center gap-2 rounded-full border border-slate-700/20 bg-white/95 px-3 py-1.5 text-[11px] font-extrabold text-slate-900 shadow-md backdrop-blur-xs">
          <span>Alta demanda:</span>
          <span className="h-2.5 w-14 rounded-full bg-gradient-to-r from-emerald-500 via-yellow-400 via-orange-500 to-red-600" />
          <span>+ Pedidos</span>
        </div>
      )}

      {/* En modo pedido entrante (hideControls): solo botón compacto de re-centrado arriba a la derecha */}
      {hideControls ? (
        <div className="absolute top-[68px] right-3 z-20">
          <button
            type="button"
            onClick={handleRecenter}
            aria-label="Centrar mapa"
            title="Centrar ruta"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white/95 text-slate-900 shadow-lg backdrop-blur-xs transition active:scale-95 hover:bg-slate-50 cursor-pointer"
          >
            <LocateFixed
              className={`h-5 w-5 ${
                following ? 'text-emerald-600' : 'text-sky-600'
              }`}
            />
          </button>
        </div>
      ) : (
        /* Controles flotantes a la derecha encima de la hoja inferior */
        <div
          className="absolute right-3 z-20 flex flex-col items-end gap-2 transition-[bottom] duration-200"
          style={{ bottom: `${controlsBottomPx}px` }}
        >
          {/* Botones Día/Noche + Zonas */}
          <div className="flex flex-col items-end gap-2">
            <button
              type="button"
              onClick={() =>
                setMapTheme((prev) => (prev === 'day' ? 'night' : 'day'))
              }
              aria-label={
                mapTheme === 'day'
                  ? 'Cambiar mapa a modo noche'
                  : 'Cambiar mapa a modo día'
              }
              className={`inline-flex h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-black shadow-md backdrop-blur-xs transition active:scale-95 cursor-pointer ${
                mapTheme === 'night'
                  ? 'border-slate-700 bg-slate-900/95 text-amber-300'
                  : 'border-slate-200 bg-white/95 text-slate-900 hover:bg-slate-50'
              }`}
            >
              {mapTheme === 'day' ? (
                <>
                  <Moon className="h-3.5 w-3.5" />
                  <span>Noche</span>
                </>
              ) : (
                <>
                  <Sun className="h-3.5 w-3.5" />
                  <span>Día</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowHeatmap((prev) => !prev)}
              aria-pressed={showHeatmap}
              title="Ver zonas donde más caen domicilios"
              className={`inline-flex h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-black shadow-md backdrop-blur-xs transition active:scale-95 cursor-pointer ${
                showHeatmap
                  ? 'border-orange-500 bg-orange-500 text-white'
                  : 'border-slate-200 bg-white/95 text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Flame
                className={`h-3.5 w-3.5 ${
                  showHeatmap ? 'text-white' : 'text-orange-600'
                }`}
              />
              <span>Zonas</span>
            </button>
          </div>

          {/* Zoom + / - */}
          <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-md backdrop-blur-xs">
            <button
              type="button"
              onClick={() => mapRef.current?.zoomIn({ duration: 220 })}
              aria-label="Acercar mapa"
              className="flex h-10 w-10 items-center justify-center border-b border-slate-200 text-slate-900 hover:bg-slate-100 active:bg-slate-200 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => mapRef.current?.zoomOut({ duration: 220 })}
              aria-label="Alejar mapa"
              className="flex h-10 w-10 items-center justify-center text-slate-900 hover:bg-slate-100 active:bg-slate-200 cursor-pointer"
            >
              <Minus className="h-4 w-4" />
            </button>
          </div>

          {/* Botón Centrar GPS */}
          <button
            type="button"
            onClick={handleRecenter}
            aria-label="Centrar en mi ubicación"
            className={`flex h-11 w-11 items-center justify-center rounded-full border shadow-lg transition active:scale-95 cursor-pointer ${
              !following
                ? 'border-sky-700 bg-sky-600 text-white animate-pulse'
                : 'border-slate-200 bg-white/95 text-slate-900 hover:bg-slate-50'
            }`}
          >
            <LocateFixed className="h-5 w-5" />
          </button>
        </div>
      )}
    </div>
  );
}
