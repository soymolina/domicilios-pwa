'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
  type GeoJSONSource,
  type MapMouseEvent,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Crosshair,
  LocateFixed,
  MapPin,
  Moon,
  Navigation,
  RotateCcw,
  Sun,
} from 'lucide-react';
import type { Profile } from '@/types/database';
import { DEFAULT_CITY_CENTER, haversineDistanceKm } from '@/lib/geo';

if (typeof window !== 'undefined') {
  setWorkerUrl(
    new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).toString()
  );
}

type MapTheme = 'day' | 'night';

const MAP_THEME_STORAGE_KEY = 'nexa_admin_map_theme';
const ROUTE_SOURCE_ID = 'nexa-route-source';
const ROUTE_LAYER_ID = 'nexa-route-layer';

const MAP_STYLES: Record<MapTheme, string> = {
  day: 'https://tiles.openfreemap.org/styles/liberty',
  night: 'https://tiles.openfreemap.org/styles/fiord',
};

export interface GeoCoords {
  lat: number;
  lng: number;
}

interface PickupMapPickerProps {
  pickupCoords: GeoCoords | null;
  deliveryCoords: GeoCoords | null;
  activePinMode: 'pickup' | 'delivery';
  onChangePinMode: (mode: 'pickup' | 'delivery') => void;
  onChangePickup: (coords: GeoCoords | null) => void;
  onChangeDelivery: (coords: GeoCoords | null) => void;
  onlineDrivers?: Profile[];
  requiredPickup?: boolean;
}

function createPinElement(
  label: 'R' | 'E',
  bgHex: string,
  titleText: string
): HTMLDivElement {
  const el = document.createElement('div');
  el.title = titleText;
  el.style.width = '32px';
  el.style.height = '32px';
  el.style.borderRadius = '9999px';
  el.style.background = bgHex;
  el.style.border = '3px solid #FFFFFF';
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

function createDriverBadgeElement(
  plateOrInitial: string,
  titleText: string,
  isNight: boolean
): HTMLDivElement {
  const el = document.createElement('div');
  el.title = titleText;
  el.style.padding = '2px 7px';
  el.style.borderRadius = '9999px';
  el.style.background = isNight ? '#064E3B' : '#0F172A';
  el.style.border = '2px solid #34D399';
  el.style.color = '#FFFFFF';
  el.style.fontWeight = '800';
  el.style.fontSize = '10px';
  el.style.whiteSpace = 'nowrap';
  el.style.cursor = 'pointer';
  el.style.boxShadow = isNight
    ? '0 0 0 2px rgba(52, 211, 153, 0.3), 0 2px 8px rgba(0, 0, 0, 0.65)'
    : '0 2px 6px rgba(15, 23, 42, 0.35)';
  el.textContent = plateOrInitial;
  return el;
}

function syncRouteLayer(
  map: MapLibreMap,
  pickup: GeoCoords | null,
  delivery: GeoCoords | null,
  isNight: boolean
): void {
  if (!map.isStyleLoaded()) return;

  const lineColor = isNight ? '#34D399' : '#059669';
  const data = {
    type: 'FeatureCollection' as const,
    features:
      pickup && delivery
        ? [
            {
              type: 'Feature' as const,
              properties: {},
              geometry: {
                type: 'LineString' as const,
                coordinates: [
                  [pickup.lng, pickup.lat],
                  [delivery.lng, delivery.lat],
                ],
              },
            },
          ]
        : [],
  };

  const existingSource = map.getSource(ROUTE_SOURCE_ID) as
    | GeoJSONSource
    | undefined;
  if (existingSource) {
    existingSource.setData(data);
    if (map.getLayer(ROUTE_LAYER_ID)) {
      map.setPaintProperty(ROUTE_LAYER_ID, 'line-color', lineColor);
    }
    return;
  }

  if (!pickup || !delivery) return;

  map.addSource(ROUTE_SOURCE_ID, {
    type: 'geojson',
    data,
  });

  map.addLayer({
    id: ROUTE_LAYER_ID,
    type: 'line',
    source: ROUTE_SOURCE_ID,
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

export default function PickupMapPicker({
  pickupCoords,
  deliveryCoords,
  activePinMode,
  onChangePinMode,
  onChangePickup,
  onChangeDelivery,
  onlineDrivers = [],
  requiredPickup = false,
}: PickupMapPickerProps) {
  const [mapTheme, setMapTheme] = useState<MapTheme>(() => {
    if (typeof window === 'undefined') return 'day';
    try {
      return window.localStorage.getItem(MAP_THEME_STORAGE_KEY) === 'night'
        ? 'night'
        : 'day';
    } catch {
      return 'day';
    }
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const appliedThemeRef = useRef<MapTheme>(mapTheme);
  const lastAutoFramedKeyRef = useRef<string>('');

  const activeModeRef = useRef<'pickup' | 'delivery'>(activePinMode);
  const onChangePickupRef = useRef(onChangePickup);
  const onChangeDeliveryRef = useRef(onChangeDelivery);
  const pickupCoordsRef = useRef(pickupCoords);
  const deliveryCoordsRef = useRef(deliveryCoords);
  const mapThemeRef = useRef<MapTheme>(mapTheme);

  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  useEffect(() => {
    activeModeRef.current = activePinMode;
  }, [activePinMode]);

  useEffect(() => {
    onChangePickupRef.current = onChangePickup;
  }, [onChangePickup]);

  useEffect(() => {
    onChangeDeliveryRef.current = onChangeDelivery;
  }, [onChangeDelivery]);

  useEffect(() => {
    pickupCoordsRef.current = pickupCoords;
  }, [pickupCoords]);

  useEffect(() => {
    deliveryCoordsRef.current = deliveryCoords;
  }, [deliveryCoords]);

  useEffect(() => {
    mapThemeRef.current = mapTheme;
  }, [mapTheme]);

  // Inicialización única de instancia MapLibre GL JS (OpenFreeMap sin API key)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const initialCenter: [number, number] = pickupCoordsRef.current
      ? [pickupCoordsRef.current.lng, pickupCoordsRef.current.lat]
      : [DEFAULT_CITY_CENTER.lng, DEFAULT_CITY_CENTER.lat];

    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container: el,
        style: MAP_STYLES[mapThemeRef.current],
        center: initialCenter,
        zoom: 14,
        attributionControl: { compact: true },
      });
    } catch {
      const errorTimer = window.setTimeout(() => {
        setGeoError(
          'No se pudo inicializar el mapa vectorial en este navegador (WebGL requerido).'
        );
      }, 0);
      return () => {
        window.clearTimeout(errorTimer);
      };
    }

    appliedThemeRef.current = mapThemeRef.current;
    map.addControl(
      new NavigationControl({ showCompass: true, visualizePitch: true }),
      'top-left'
    );

    map.on('style.load', () => {
      try {
        syncRouteLayer(
          map,
          pickupCoordsRef.current,
          deliveryCoordsRef.current,
          mapThemeRef.current === 'night'
        );
      } catch {
        // Ignorar errores transitorios mientras carga el estilo
      }
    });

    map.on('click', (evt: MapMouseEvent) => {
      const clicked = {
        lat: Math.round(evt.lngLat.lat * 100000) / 100000,
        lng: Math.round(evt.lngLat.lng * 100000) / 100000,
      };
      if (activeModeRef.current === 'pickup') {
        onChangePickupRef.current(clicked);
      } else {
        onChangeDeliveryRef.current(clicked);
      }
    });

    mapRef.current = map;

    const resizeTimer = window.setTimeout(() => {
      map.resize();
    }, 150);

    return () => {
      window.clearTimeout(resizeTimer);
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Cambio de estilo Día / Noche sin recrear el mapa
  useEffect(() => {
    try {
      window.localStorage.setItem(MAP_THEME_STORAGE_KEY, mapTheme);
    } catch {
      // Ignorar si localStorage no está disponible
    }

    const map = mapRef.current;
    if (!map || appliedThemeRef.current === mapTheme) return;

    appliedThemeRef.current = mapTheme;
    map.setStyle(MAP_STYLES[mapTheme], { diff: false });
  }, [mapTheme]);

  // Sincronización de marcadores de repartidores, recogida, entrega y ruta
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];

    const isNight = mapTheme === 'night';

    onlineDrivers.forEach((driver) => {
      if (
        driver.is_online &&
        typeof driver.last_lat === 'number' &&
        Number.isFinite(driver.last_lat) &&
        typeof driver.last_lng === 'number' &&
        Number.isFinite(driver.last_lng)
      ) {
        const tag =
          driver.vehicle_plate || driver.full_name.split(' ')[0] || 'Moto';
        const label = `${driver.full_name} (${driver.vehicle_plate || 'Sin placa'})`;
        const el = createDriverBadgeElement(tag, label, isNight);
        const marker = new Marker({ element: el, anchor: 'center' })
          .setLngLat([driver.last_lng, driver.last_lat])
          .setPopup(new Popup({ offset: 16, closeButton: false }).setText(label))
          .addTo(map);
        markersRef.current.push(marker);
      }
    });

    if (pickupCoords) {
      const el = createPinElement('R', '#059669', 'Punto de Recogida (R)');
      const marker = new Marker({ element: el, anchor: 'center' })
        .setLngLat([pickupCoords.lng, pickupCoords.lat])
        .setPopup(
          new Popup({ offset: 18, closeButton: false }).setText(
            'Punto de Recogida (R)'
          )
        )
        .addTo(map);
      markersRef.current.push(marker);
    }

    if (deliveryCoords) {
      const el = createPinElement('E', '#D97706', 'Punto de Entrega (E)');
      const marker = new Marker({ element: el, anchor: 'center' })
        .setLngLat([deliveryCoords.lng, deliveryCoords.lat])
        .setPopup(
          new Popup({ offset: 18, closeButton: false }).setText(
            'Punto de Entrega (E)'
          )
        )
        .addTo(map);
      markersRef.current.push(marker);
    }

    try {
      syncRouteLayer(map, pickupCoords, deliveryCoords, isNight);
    } catch {
      // Se reintentará automáticamente en el evento style.load
    }

    const frameKey = `${
      pickupCoords ? `${pickupCoords.lat},${pickupCoords.lng}` : ''
    }|${deliveryCoords ? `${deliveryCoords.lat},${deliveryCoords.lng}` : ''}`;

    if (frameKey === '|') {
      lastAutoFramedKeyRef.current = '';
    } else if (frameKey !== lastAutoFramedKeyRef.current) {
      lastAutoFramedKeyRef.current = frameKey;
      try {
        if (pickupCoords && deliveryCoords) {
          const bounds = new LngLatBounds(
            [pickupCoords.lng, pickupCoords.lat],
            [pickupCoords.lng, pickupCoords.lat]
          );
          bounds.extend([deliveryCoords.lng, deliveryCoords.lat]);
          map.fitBounds(bounds, {
            padding: 48,
            maxZoom: 16,
            duration: 450,
          });
        } else {
          const single = pickupCoords || deliveryCoords;
          if (single && !map.getBounds().contains([single.lng, single.lat])) {
            map.flyTo({
              center: [single.lng, single.lat],
              zoom: Math.max(map.getZoom(), 15),
              duration: 450,
            });
          }
        }
      } catch {
        // Ignorar errores transitorios de cámara mientras carga el estilo
      }
    }
  }, [pickupCoords, deliveryCoords, onlineDrivers, mapTheme]);

  const handleSetCenterQuickPin = () => {
    setGeoError(null);
    const coords = {
      lat: DEFAULT_CITY_CENTER.lat,
      lng: DEFAULT_CITY_CENTER.lng,
    };
    onChangePickup(coords);
    if (mapRef.current) {
      mapRef.current.flyTo({
        center: [coords.lng, coords.lat],
        zoom: 15,
        duration: 600,
      });
    }
  };

  const handleUseMyLocation = () => {
    setGeoError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoError('Tu navegador no soporta geolocalización.');
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const coords = {
          lat: Math.round(position.coords.latitude * 100000) / 100000,
          lng: Math.round(position.coords.longitude * 100000) / 100000,
        };
        if (activeModeRef.current === 'pickup') {
          onChangePickup(coords);
        } else {
          onChangeDelivery(coords);
        }
        if (mapRef.current) {
          mapRef.current.flyTo({
            center: [coords.lng, coords.lat],
            zoom: 15,
            duration: 600,
          });
        }
        setLocating(false);
      },
      () => {
        setLocating(false);
        setGeoError(
          'No se pudo obtener tu GPS. Verifica los permisos de ubicación del navegador o marca el pin manualmente.'
        );
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const distanceKm =
    pickupCoords && deliveryCoords
      ? haversineDistanceKm(
          pickupCoords.lat,
          pickupCoords.lng,
          deliveryCoords.lat,
          deliveryCoords.lng
        )
      : null;

  return (
    <div className="rounded-2xl border-2 border-slate-300 bg-slate-50 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChangePinMode('pickup')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
              activePinMode === 'pickup'
                ? 'bg-[#059669] text-white shadow-sm'
                : 'bg-white text-slate-800 border-2 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            Pin Recogida (R)
          </button>

          <button
            type="button"
            onClick={() => onChangePinMode('delivery')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
              activePinMode === 'delivery'
                ? 'bg-[#D97706] text-white shadow-sm'
                : 'bg-white text-slate-800 border-2 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <Navigation className="w-3.5 h-3.5" />
            Pin Entrega (E)
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleUseMyLocation}
            disabled={locating}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-extrabold bg-[#0F172A] hover:bg-slate-800 text-white cursor-pointer disabled:opacity-60 transition-colors"
            title="Centrar mapa y colocar pin en tu ubicación actual"
          >
            <LocateFixed
              className={`w-3.5 h-3.5 ${locating ? 'animate-spin' : ''}`}
            />
            {locating ? 'Ubicando...' : 'Mi ubicación'}
          </button>

          <button
            type="button"
            onClick={handleSetCenterQuickPin}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-extrabold bg-emerald-50 hover:bg-emerald-100 text-[#065F46] border-2 border-emerald-400 cursor-pointer transition-colors"
          >
            <Crosshair className="w-3.5 h-3.5" />
            Centro Valledupar
          </button>

          {(pickupCoords || deliveryCoords) && (
            <button
              type="button"
              onClick={() => {
                onChangePickup(null);
                onChangeDelivery(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 cursor-pointer"
              title="Limpiar pines del mapa"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Limpiar
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              setMapTheme((prev) => (prev === 'day' ? 'night' : 'day'))
            }
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
              mapTheme === 'night'
                ? 'bg-slate-900 hover:bg-slate-800 text-amber-300 border-2 border-slate-700'
                : 'bg-white hover:bg-slate-100 text-slate-800 border-2 border-slate-300'
            }`}
            title={
              mapTheme === 'day'
                ? 'Cambiar mapa a modo noche'
                : 'Cambiar mapa a modo día'
            }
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
      </div>

      <p className="text-xs font-semibold text-slate-700">
        Haz clic en el mapa para ubicar el{' '}
        <strong className="text-[#0F172A]">
          {activePinMode === 'pickup'
            ? 'Pin de Recogida (R)'
            : 'Pin de Entrega (E)'}
        </strong>
        . Los puntos oscuros muestran repartidores conectados con GPS.
      </p>

      {geoError && (
        <div className="rounded-xl bg-red-50 border-2 border-[#DC2626] px-3 py-2 text-xs font-bold text-[#991B1B]">
          {geoError}
        </div>
      )}

      {requiredPickup && !pickupCoords && (
        <div className="rounded-xl bg-amber-50 border-2 border-amber-400 px-3 py-2 text-xs font-extrabold text-[#92400E]">
          Modo &ldquo;El más cercano&rdquo; requiere Pin de Recogida (R): haz clic en el mapa o pulsa &ldquo;Centro Valledupar&rdquo;.
        </div>
      )}

      <div
        className={`relative w-full h-60 sm:h-72 rounded-xl border-2 overflow-hidden ${
          mapTheme === 'night'
            ? 'border-slate-700 bg-[#334155]'
            : 'border-slate-300 bg-[#f8f4f0]'
        }`}
      >
        <div
          ref={containerRef}
          className="w-full h-full"
          aria-label="Mapa interactivo de recogida y entrega"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-800">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            Recogida (R):{' '}
            {pickupCoords ? (
              <code className="font-mono text-[#065F46] bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-300">
                {pickupCoords.lat.toFixed(4)}, {pickupCoords.lng.toFixed(4)}
              </code>
            ) : (
              <span className="text-slate-500">Sin pin</span>
            )}
          </span>
          <span>
            Entrega (E):{' '}
            {deliveryCoords ? (
              <code className="font-mono text-[#92400E] bg-amber-50 px-1.5 py-0.5 rounded border border-amber-300">
                {deliveryCoords.lat.toFixed(4)}, {deliveryCoords.lng.toFixed(4)}
              </code>
            ) : (
              <span className="text-slate-500">Opcional</span>
            )}
          </span>
        </div>

        {distanceKm !== null && (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0F172A] text-white font-extrabold">
            Distancia est.: {distanceKm.toFixed(2)} km
          </span>
        )}
      </div>
    </div>
  );
}
