'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  type GeoJSONSource,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Moon, ScanSearch, Sun } from 'lucide-react';
import type { Order, Profile } from '@/types/database';
import { DEFAULT_CITY_CENTER } from '@/lib/geo';
import {
  ensureMapLibreWorker,
  type HeatmapRange,
  MAP_STYLES,
  type MapTheme,
  readStoredMapTheme,
  syncHeatmapLayer,
  writeStoredMapTheme,
} from '@/lib/mapConfig';

ensureMapLibreWorker();

const FLEET_ROUTE_SOURCE_ID = 'nexa-fleet-route-source';
const FLEET_ROUTE_LAYER_ID = 'nexa-fleet-route-layer';

interface AdminLiveFleetMapProps {
  drivers: Profile[];
  orders: Order[];
  followedDriverId: string | null;
  onSelectDriver: (driverId: string | null) => void;
  showHeatmap: boolean;
  heatmapRange: HeatmapRange;
}

function createDriverLivePill(params: {
  label: string;
  titleText: string;
  isBusy: boolean;
  isFollowed: boolean;
}): HTMLDivElement {
  const { label, titleText, isBusy, isFollowed } = params;
  const wrapper = document.createElement('div');
  wrapper.style.position = 'relative';
  wrapper.style.display = 'inline-flex';
  wrapper.style.alignItems = 'center';
  wrapper.style.justifyContent = 'center';
  wrapper.style.cursor = 'pointer';
  wrapper.title = titleText;

  if (isFollowed) {
    const pulse = document.createElement('div');
    pulse.className = 'nexa-gps-pulse';
    pulse.style.position = 'absolute';
    pulse.style.inset = '-4px';
    pulse.style.borderRadius = '9999px';
    pulse.style.background = isBusy
      ? 'rgba(217, 119, 6, 0.45)'
      : 'rgba(16, 185, 129, 0.45)';
    wrapper.appendChild(pulse);
  }

  const badge = document.createElement('div');
  badge.style.position = 'relative';
  badge.style.padding = '4px 9px';
  badge.style.borderRadius = '9999px';
  badge.style.background = isBusy ? '#D97706' : '#059669';
  badge.style.border = isFollowed ? '3px solid #0F172A' : '2px solid #FFFFFF';
  badge.style.color = '#FFFFFF';
  badge.style.fontWeight = '900';
  badge.style.fontSize = '11px';
  badge.style.whiteSpace = 'nowrap';
  badge.style.boxShadow = isFollowed
    ? '0 0 0 3px rgba(52, 211, 153, 0.55), 0 4px 12px rgba(15, 23, 42, 0.45)'
    : '0 2px 8px rgba(15, 23, 42, 0.38)';
  badge.textContent = label;

  wrapper.appendChild(badge);
  return wrapper;
}

function createOrderMarkerPin(label: 'R' | 'E', bgHex: string): HTMLDivElement {
  const el = document.createElement('div');
  el.style.width = '30px';
  el.style.height = '30px';
  el.style.borderRadius = '9999px';
  el.style.background = bgHex;
  el.style.border = '2.5px solid #FFFFFF';
  el.style.color = '#FFFFFF';
  el.style.fontWeight = '900';
  el.style.fontSize = '13px';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.boxShadow = '0 3px 8px rgba(15, 23, 42, 0.38)';
  el.style.cursor = 'pointer';
  el.textContent = label;
  return el;
}

function syncFollowedOrderRoute(
  map: MapLibreMap,
  order: Order | null,
  isNight: boolean,
  forceStyleReady = false
): void {
  if (!forceStyleReady && !map.isStyleLoaded()) return;

  const hasCoords =
    order &&
    typeof order.pickup_lat === 'number' &&
    Number.isFinite(order.pickup_lat) &&
    typeof order.pickup_lng === 'number' &&
    Number.isFinite(order.pickup_lng) &&
    typeof order.delivery_lat === 'number' &&
    Number.isFinite(order.delivery_lat) &&
    typeof order.delivery_lng === 'number' &&
    Number.isFinite(order.delivery_lng);

  const lineColor = isNight ? '#34D399' : '#059669';
  const data = {
    type: 'FeatureCollection' as const,
    features: hasCoords
      ? [
          {
            type: 'Feature' as const,
            properties: {},
            geometry: {
              type: 'LineString' as const,
              coordinates: [
                [order.pickup_lng as number, order.pickup_lat as number],
                [order.delivery_lng as number, order.delivery_lat as number],
              ],
            },
          },
        ]
      : [],
  };

  const existing = map.getSource(FLEET_ROUTE_SOURCE_ID) as
    | GeoJSONSource
    | undefined;
  if (existing) {
    existing.setData(data);
    if (map.getLayer(FLEET_ROUTE_LAYER_ID)) {
      map.setPaintProperty(FLEET_ROUTE_LAYER_ID, 'line-color', lineColor);
    }
    return;
  }

  if (!hasCoords) return;

  map.addSource(FLEET_ROUTE_SOURCE_ID, {
    type: 'geojson',
    data,
  });

  map.addLayer({
    id: FLEET_ROUTE_LAYER_ID,
    type: 'line',
    source: FLEET_ROUTE_SOURCE_ID,
    layout: {
      'line-join': 'round',
      'line-cap': 'round',
    },
    paint: {
      'line-color': lineColor,
      'line-width': 4,
      'line-dasharray': [2, 2],
    },
  });
}

export default function AdminLiveFleetMap({
  drivers,
  orders,
  followedDriverId,
  onSelectDriver,
  showHeatmap,
  heatmapRange,
}: AdminLiveFleetMapProps) {
  const [mapTheme, setMapTheme] = useState<MapTheme>(() => readStoredMapTheme());

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const appliedThemeRef = useRef<MapTheme>(mapTheme);
  const styleReadyRef = useRef(false);

  const onSelectDriverRef = useRef(onSelectDriver);
  const mapThemeRef = useRef(mapTheme);
  const ordersRef = useRef(orders);
  const showHeatmapRef = useRef(showHeatmap);
  const heatmapRangeRef = useRef(heatmapRange);
  const followedOrderRef = useRef<Order | null>(null);

  const activeOrdersByDriver = useMemo(() => {
    const map = new Map<string, Order>();
    orders.forEach((ord) => {
      if (
        (ord.status === 'accepted' || ord.status === 'picked_up') &&
        ord.driver_id
      ) {
        map.set(ord.driver_id, ord);
      }
    });
    return map;
  }, [orders]);

  const followedOrder = useMemo(
    () =>
      followedDriverId
        ? activeOrdersByDriver.get(followedDriverId) ?? null
        : null,
    [activeOrdersByDriver, followedDriverId]
  );

  useEffect(() => {
    onSelectDriverRef.current = onSelectDriver;
  }, [onSelectDriver]);
  useEffect(() => {
    mapThemeRef.current = mapTheme;
  }, [mapTheme]);
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);
  useEffect(() => {
    showHeatmapRef.current = showHeatmap;
  }, [showHeatmap]);
  useEffect(() => {
    heatmapRangeRef.current = heatmapRange;
  }, [heatmapRange]);
  useEffect(() => {
    followedOrderRef.current = followedOrder;
  }, [followedOrder]);

  // Inicialización única del mapa MapLibre GL
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = new MapLibreMap({
      container: el,
      style: MAP_STYLES[mapThemeRef.current],
      center: [DEFAULT_CITY_CENTER.lng, DEFAULT_CITY_CENTER.lat],
      zoom: 13.5,
      attributionControl: { compact: true },
    });

    appliedThemeRef.current = mapThemeRef.current;
    map.addControl(
      new NavigationControl({ showCompass: true, visualizePitch: true }),
      'top-left'
    );

    map.on('style.load', () => {
      styleReadyRef.current = true;
      try {
        syncHeatmapLayer(
          map,
          ordersRef.current,
          showHeatmapRef.current,
          heatmapRangeRef.current,
          true
        );
        syncFollowedOrderRoute(
          map,
          followedOrderRef.current,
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

    return () => {
      styleReadyRef.current = false;
      window.clearTimeout(resizeTimer);
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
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

  // Marcadores de flota en vivo, pines del pedido seguido y capa de calor
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    drivers.forEach((driver) => {
      const activeOrd = activeOrdersByDriver.get(driver.id);
      const isBusy = Boolean(activeOrd);
      if (
        (!driver.is_online && !isBusy) ||
        typeof driver.last_lat !== 'number' ||
        !Number.isFinite(driver.last_lat) ||
        typeof driver.last_lng !== 'number' ||
        !Number.isFinite(driver.last_lng)
      ) {
        return;
      }

      const isFollowed = driver.id === followedDriverId;
      const shortName =
        driver.vehicle_plate || driver.full_name.split(' ')[0] || 'Moto';
      const label = activeOrd
        ? `${shortName} · ${activeOrd.order_code}`
        : shortName;
      const titleText = `${driver.full_name} · ${
        isBusy
          ? `En curso (${activeOrd?.order_code})${
              !driver.is_online ? ' · Apagado al finalizar' : ''
            }`
          : 'Disponible'
      }`;

      const el = createDriverLivePill({
        label,
        titleText,
        isBusy,
        isFollowed,
      });
      el.addEventListener('click', (evt) => {
        evt.stopPropagation();
        onSelectDriverRef.current(driver.id);
      });

      const marker = new Marker({ element: el, anchor: 'center' })
        .setLngLat([driver.last_lng, driver.last_lat])
        .addTo(map);
      markersRef.current.push(marker);
    });

    if (followedOrder) {
      if (
        typeof followedOrder.pickup_lat === 'number' &&
        Number.isFinite(followedOrder.pickup_lat) &&
        typeof followedOrder.pickup_lng === 'number' &&
        Number.isFinite(followedOrder.pickup_lng)
      ) {
        const el = createOrderMarkerPin('R', '#059669');
        const m = new Marker({ element: el, anchor: 'center' })
          .setLngLat([followedOrder.pickup_lng, followedOrder.pickup_lat])
          .setPopup(
            new Popup({ offset: 16, closeButton: false }).setText(
              `Recogida ${followedOrder.order_code}: ${followedOrder.pickup_address}`
            )
          )
          .addTo(map);
        markersRef.current.push(m);
      }

      if (
        typeof followedOrder.delivery_lat === 'number' &&
        Number.isFinite(followedOrder.delivery_lat) &&
        typeof followedOrder.delivery_lng === 'number' &&
        Number.isFinite(followedOrder.delivery_lng)
      ) {
        const el = createOrderMarkerPin('E', '#D97706');
        const m = new Marker({ element: el, anchor: 'center' })
          .setLngLat([followedOrder.delivery_lng, followedOrder.delivery_lat])
          .setPopup(
            new Popup({ offset: 16, closeButton: false }).setText(
              `Entrega ${followedOrder.order_code}: ${followedOrder.delivery_address}`
            )
          )
          .addTo(map);
        markersRef.current.push(m);
      }
    }

    try {
      syncFollowedOrderRoute(
        map,
        followedOrder,
        mapTheme === 'night',
        styleReadyRef.current
      );
      syncHeatmapLayer(
        map,
        orders,
        showHeatmap,
        heatmapRange,
        styleReadyRef.current
      );
    } catch {
      // Se reintentará al terminar style.load
    }
  }, [
    drivers,
    orders,
    activeOrdersByDriver,
    followedDriverId,
    followedOrder,
    showHeatmap,
    heatmapRange,
    mapTheme,
  ]);

  // Seguimiento automático en vivo cuando se selecciona un repartidor
  const followedDriver = useMemo(
    () =>
      followedDriverId
        ? drivers.find((d) => d.id === followedDriverId) ?? null
        : null,
    [drivers, followedDriverId]
  );

  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      !followedDriver ||
      typeof followedDriver.last_lat !== 'number' ||
      !Number.isFinite(followedDriver.last_lat) ||
      typeof followedDriver.last_lng !== 'number' ||
      !Number.isFinite(followedDriver.last_lng)
    ) {
      return;
    }

    map.easeTo({
      center: [followedDriver.last_lng, followedDriver.last_lat],
      zoom: Math.max(map.getZoom(), 15),
      duration: 750,
    });
  }, [
    followedDriver,
    followedDriver?.last_lat,
    followedDriver?.last_lng,
  ]);

  const handleFitAllFleet = () => {
    onSelectDriver(null);
    const map = mapRef.current;
    if (!map) return;

    const onlineCoords = drivers.filter(
      (d) =>
        (d.is_online || activeOrdersByDriver.has(d.id)) &&
        typeof d.last_lat === 'number' &&
        Number.isFinite(d.last_lat) &&
        typeof d.last_lng === 'number' &&
        Number.isFinite(d.last_lng)
    );

    if (onlineCoords.length === 0) {
      map.flyTo({
        center: [DEFAULT_CITY_CENTER.lng, DEFAULT_CITY_CENTER.lat],
        zoom: 13.5,
        duration: 600,
      });
      return;
    }

    if (onlineCoords.length === 1) {
      map.flyTo({
        center: [
          onlineCoords[0].last_lng as number,
          onlineCoords[0].last_lat as number,
        ],
        zoom: 15,
        duration: 600,
      });
      return;
    }

    const bounds = new LngLatBounds();
    onlineCoords.forEach((d) => {
      bounds.extend([d.last_lng as number, d.last_lat as number]);
    });
    map.fitBounds(bounds, { padding: 64, maxZoom: 15, duration: 700 });
  };

  return (
    <div
      className={`relative w-full h-full min-h-[480px] rounded-2xl border-2 overflow-hidden ${
        mapTheme === 'night'
          ? 'border-slate-700 bg-[#334155]'
          : 'border-slate-300 bg-[#f8f4f0]'
      }`}
    >
      <div
        ref={containerRef}
        className="w-full h-full"
        aria-label="Mapa en vivo de la flota de repartidores"
      />

      {/* Controles flotantes arriba a la derecha */}
      <div className="absolute top-3 right-3 z-20 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={handleFitAllFleet}
          className="inline-flex items-center gap-1.5 rounded-xl border-2 border-slate-300 bg-white/95 hover:bg-white px-3 py-1.5 text-xs font-extrabold text-slate-900 shadow-sm cursor-pointer backdrop-blur-xs"
        >
          <ScanSearch className="w-3.5 h-3.5 text-[#059669]" />
          Ver toda la flota
        </button>

        <button
          type="button"
          onClick={() =>
            setMapTheme((prev) => (prev === 'day' ? 'night' : 'day'))
          }
          className={`inline-flex items-center gap-1.5 rounded-xl border-2 px-3 py-1.5 text-xs font-extrabold shadow-sm cursor-pointer backdrop-blur-xs ${
            mapTheme === 'night'
              ? 'border-slate-700 bg-slate-900/95 text-amber-300'
              : 'border-slate-300 bg-white/95 text-slate-900'
          }`}
        >
          {mapTheme === 'day' ? (
            <>
              <Moon className="w-3.5 h-3.5" />
              Noche
            </>
          ) : (
            <>
              <Sun className="w-3.5 h-3.5" />
              Día
            </>
          )}
        </button>
      </div>

      {/* Leyenda flotante */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-20 flex flex-wrap items-center gap-3 rounded-xl border border-slate-300/80 bg-white/95 px-3 py-1.5 text-[11px] font-extrabold text-slate-800 shadow-sm backdrop-blur-xs">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#059669]" />
          Disponible
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#D97706]" />
          En servicio
        </span>
        {showHeatmap && (
          <span className="inline-flex items-center gap-1.5">
            <span>Demanda:</span>
            <span className="h-2.5 w-16 rounded-full bg-gradient-to-r from-emerald-500 via-yellow-400 via-orange-500 to-red-600" />
          </span>
        )}
      </div>
    </div>
  );
}
