'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  type GeoJSONSource,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Flame,
  LocateFixed,
  Maximize2,
  Minimize2,
  Moon,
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

ensureMapLibreWorker();

const DRIVER_ROUTE_SOURCE_ID = 'nexa-driver-route-source';
const DRIVER_ROUTE_LAYER_ID = 'nexa-driver-route-layer';

interface DriverLiveMapProps {
  driver: Profile;
  livePosition: LivePosition | null;
  activeOrder: Order | null;
  pendingOrders: Order[];
  allOrders: Order[];
}

function createSelfGpsElement(isSimulated: boolean): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.style.position = 'relative';
  wrapper.style.width = '28px';
  wrapper.style.height = '28px';
  wrapper.style.display = 'flex';
  wrapper.style.alignItems = 'center';
  wrapper.style.justifyContent = 'center';
  wrapper.title = isSimulated
    ? 'Tu ubicación (simulada)'
    : 'Tu ubicación GPS en vivo';

  const pulse = document.createElement('div');
  pulse.className = 'nexa-gps-pulse';
  pulse.style.position = 'absolute';
  pulse.style.width = '26px';
  pulse.style.height = '26px';
  pulse.style.borderRadius = '9999px';
  pulse.style.background = isSimulated
    ? 'rgba(217, 119, 6, 0.45)'
    : 'rgba(14, 165, 233, 0.45)';

  const core = document.createElement('div');
  core.style.position = 'relative';
  core.style.width = '16px';
  core.style.height = '16px';
  core.style.borderRadius = '9999px';
  core.style.background = isSimulated ? '#D97706' : '#0284C7';
  core.style.border = '3px solid #FFFFFF';
  core.style.boxShadow = '0 2px 8px rgba(15, 23, 42, 0.45)';

  wrapper.appendChild(pulse);
  wrapper.appendChild(core);
  return wrapper;
}

function createOrderPinElement(
  label: string,
  bgHex: string,
  isPill = false
): HTMLDivElement {
  const el = document.createElement('div');
  if (isPill) {
    el.style.padding = '3px 7px';
    el.style.borderRadius = '9999px';
    el.style.fontSize = '11px';
  } else {
    el.style.width = '30px';
    el.style.height = '30px';
    el.style.borderRadius = '9999px';
    el.style.fontSize = '13px';
  }
  el.style.background = bgHex;
  el.style.border = '2.5px solid #FFFFFF';
  el.style.color = '#FFFFFF';
  el.style.fontWeight = '900';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.boxShadow = '0 3px 8px rgba(15, 23, 42, 0.38)';
  el.style.cursor = 'pointer';
  el.textContent = label;
  return el;
}

function syncDriverRouteLayer(
  map: MapLibreMap,
  activeOrder: Order | null,
  isNight: boolean,
  forceStyleReady = false
): void {
  if (!forceStyleReady && !map.isStyleLoaded()) return;

  const hasCoords =
    activeOrder &&
    typeof activeOrder.pickup_lat === 'number' &&
    Number.isFinite(activeOrder.pickup_lat) &&
    typeof activeOrder.pickup_lng === 'number' &&
    Number.isFinite(activeOrder.pickup_lng) &&
    typeof activeOrder.delivery_lat === 'number' &&
    Number.isFinite(activeOrder.delivery_lat) &&
    typeof activeOrder.delivery_lng === 'number' &&
    Number.isFinite(activeOrder.delivery_lng);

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
                [
                  activeOrder.pickup_lng as number,
                  activeOrder.pickup_lat as number,
                ],
                [
                  activeOrder.delivery_lng as number,
                  activeOrder.delivery_lat as number,
                ],
              ],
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
    if (map.getLayer(DRIVER_ROUTE_LAYER_ID)) {
      map.setPaintProperty(DRIVER_ROUTE_LAYER_ID, 'line-color', lineColor);
    }
    return;
  }

  if (!hasCoords) return;

  map.addSource(DRIVER_ROUTE_SOURCE_ID, {
    type: 'geojson',
    data,
  });

  map.addLayer({
    id: DRIVER_ROUTE_LAYER_ID,
    type: 'line',
    source: DRIVER_ROUTE_SOURCE_ID,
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

export default function DriverLiveMap({
  driver,
  livePosition,
  activeOrder,
  pendingOrders,
  allOrders,
}: DriverLiveMapProps) {
  const [mapTheme, setMapTheme] = useState<MapTheme>(() => readStoredMapTheme());
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [following, setFollowing] = useState(true);
  const [expanded, setExpanded] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const selfMarkerRef = useRef<Marker | null>(null);
  const orderMarkersRef = useRef<Marker[]>([]);
  const appliedThemeRef = useRef<MapTheme>(mapTheme);
  const styleReadyRef = useRef(false);

  const mapThemeRef = useRef(mapTheme);
  const showHeatmapRef = useRef(showHeatmap);
  const activeOrderRef = useRef(activeOrder);
  const allOrdersRef = useRef(allOrders);
  const followingRef = useRef(following);

  useEffect(() => {
    mapThemeRef.current = mapTheme;
  }, [mapTheme]);
  useEffect(() => {
    showHeatmapRef.current = showHeatmap;
  }, [showHeatmap]);
  useEffect(() => {
    activeOrderRef.current = activeOrder;
  }, [activeOrder]);
  useEffect(() => {
    allOrdersRef.current = allOrders;
  }, [allOrders]);
  useEffect(() => {
    followingRef.current = following;
  }, [following]);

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

  const initialCenterRef = useRef(currentCenter);

  // Inicialización única del mapa MapLibre GL
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = new MapLibreMap({
      container: el,
      style: MAP_STYLES[mapThemeRef.current],
      center: [initialCenterRef.current.lng, initialCenterRef.current.lat],
      zoom: 15,
      attributionControl: { compact: true },
    });

    appliedThemeRef.current = mapThemeRef.current;
    map.addControl(
      new NavigationControl({ showCompass: true, showZoom: true }),
      'top-left'
    );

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
          activeOrderRef.current,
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

  // Posición en vivo del repartidor + seguimiento suave de cámara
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

    if (followingRef.current) {
      map.easeTo({
        center: [currentCenter.lng, currentCenter.lat],
        zoom: Math.max(map.getZoom(), 15),
        duration: 700,
      });
    }
  }, [currentCenter.lat, currentCenter.lng, currentCenter.simulated]);

  // Pines de pedidos activos / disponibles + capa de zonas calientes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    orderMarkersRef.current.forEach((m) => m.remove());
    orderMarkersRef.current = [];

    if (activeOrder) {
      if (
        typeof activeOrder.pickup_lat === 'number' &&
        Number.isFinite(activeOrder.pickup_lat) &&
        typeof activeOrder.pickup_lng === 'number' &&
        Number.isFinite(activeOrder.pickup_lng)
      ) {
        const el = createOrderPinElement('R', '#059669');
        const m = new Marker({ element: el, anchor: 'center' })
          .setLngLat([activeOrder.pickup_lng, activeOrder.pickup_lat])
          .setPopup(
            new Popup({ offset: 16, closeButton: false }).setText(
              `Recogida: ${activeOrder.pickup_address}`
            )
          )
          .addTo(map);
        orderMarkersRef.current.push(m);
      }
      if (
        typeof activeOrder.delivery_lat === 'number' &&
        Number.isFinite(activeOrder.delivery_lat) &&
        typeof activeOrder.delivery_lng === 'number' &&
        Number.isFinite(activeOrder.delivery_lng)
      ) {
        const el = createOrderPinElement('E', '#D97706');
        const m = new Marker({ element: el, anchor: 'center' })
          .setLngLat([activeOrder.delivery_lng, activeOrder.delivery_lat])
          .setPopup(
            new Popup({ offset: 16, closeButton: false }).setText(
              `Entrega: ${activeOrder.delivery_address}`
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
          const el = createOrderPinElement(
            formatCOP(ord.delivery_fee),
            '#059669',
            true
          );
          const m = new Marker({ element: el, anchor: 'center' })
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
        activeOrder,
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
  }, [activeOrder, pendingOrders, allOrders, showHeatmap, mapTheme]);

  const handleRecenter = () => {
    setFollowing(true);
    mapRef.current?.flyTo({
      center: [currentCenter.lng, currentCenter.lat],
      zoom: 15.5,
      duration: 600,
    });
  };

  const handleToggleExpand = () => {
    setExpanded((prev) => !prev);
    window.setTimeout(() => {
      mapRef.current?.resize();
    }, 240);
  };

  return (
    <section
      aria-label="Mapa en vivo del repartidor"
      className="rounded-3xl border-2 border-slate-300 bg-white p-3 shadow-sm space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`h-2.5 w-2.5 rounded-full shrink-0 ${
              currentCenter.simulated
                ? 'bg-amber-500 animate-pulse'
                : 'bg-sky-500 animate-pulse'
            }`}
          />
          <p className="text-xs font-black uppercase tracking-wider text-slate-800 truncate">
            Mapa en vivo ·{' '}
            {following ? 'Siguiendo tu ruta' : 'Vista libre'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!following && (
            <button
              type="button"
              onClick={handleRecenter}
              className="inline-flex items-center gap-1 rounded-xl bg-sky-600 hover:bg-sky-700 px-2.5 py-1.5 text-xs font-black text-white shadow-xs cursor-pointer"
            >
              <LocateFixed className="h-3.5 w-3.5" />
              Centrar
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowHeatmap((prev) => !prev)}
            className={`inline-flex items-center gap-1 rounded-xl border-2 px-2.5 py-1.5 text-xs font-extrabold cursor-pointer transition-colors ${
              showHeatmap
                ? 'border-orange-500 bg-orange-50 text-orange-950'
                : 'border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100'
            }`}
            title="Ver zonas donde más caen domicilios"
          >
            <Flame
              className={`h-3.5 w-3.5 ${
                showHeatmap ? 'text-orange-600' : 'text-slate-600'
              }`}
            />
            Zonas
          </button>

          <button
            type="button"
            onClick={() =>
              setMapTheme((prev) => (prev === 'day' ? 'night' : 'day'))
            }
            className={`inline-flex items-center gap-1 rounded-xl border-2 px-2.5 py-1.5 text-xs font-extrabold cursor-pointer transition-colors ${
              mapTheme === 'night'
                ? 'border-slate-700 bg-slate-900 text-amber-300'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
            }`}
          >
            {mapTheme === 'day' ? (
              <>
                <Moon className="h-3.5 w-3.5" />
                Noche
              </>
            ) : (
              <>
                <Sun className="h-3.5 w-3.5" />
                Día
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleToggleExpand}
            aria-label={expanded ? 'Reducir mapa' : 'Ampliar mapa'}
            className="inline-flex items-center gap-1 rounded-xl border-2 border-slate-300 bg-white hover:bg-slate-100 px-2 py-1.5 text-xs font-extrabold text-slate-800 cursor-pointer"
          >
            {expanded ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Contenedor dedicado: la clase de containerRef permanece estática para conservar maplibregl-map */}
      <div
        className={`relative w-full rounded-2xl border-2 overflow-hidden transition-[height] duration-200 ${
          expanded ? 'h-[380px]' : 'h-60'
        } ${
          mapTheme === 'night'
            ? 'border-slate-700 bg-[#334155]'
            : 'border-slate-300 bg-[#f8f4f0]'
        }`}
      >
        <div
          ref={containerRef}
          className="w-full h-full"
          aria-label="Mapa en tiempo real del repartidor"
        />

        {showHeatmap && (
          <div className="pointer-events-none absolute bottom-2 left-2 z-20 flex items-center gap-2 rounded-xl border border-slate-700/30 bg-white/95 px-2.5 py-1 text-[11px] font-extrabold text-slate-900 shadow-sm backdrop-blur-xs">
            <span>Alta demanda:</span>
            <span className="h-2.5 w-16 rounded-full bg-gradient-to-r from-emerald-500 via-yellow-400 via-orange-500 to-red-600" />
            <span>+ Pedidos</span>
          </div>
        )}
      </div>
    </section>
  );
}
