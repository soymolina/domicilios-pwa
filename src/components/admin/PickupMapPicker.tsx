'use client';

import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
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

type MapTheme = 'day' | 'night';

const MAP_THEME_STORAGE_KEY = 'nexa_admin_map_theme';

const TILE_LAYERS: Record<
  MapTheme,
  { url: string; attribution: string; maxZoom: number }
> = {
  day: {
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 20,
  },
  night: {
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 20,
  },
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

function createPinIcon(label: string, bgHex: string, borderHex: string): L.DivIcon {
  return L.divIcon({
    className: 'domicentral-custom-pin',
    html: `<div style="
      width: 32px;
      height: 32px;
      border-radius: 9999px;
      background: ${bgHex};
      border: 3px solid ${borderHex};
      color: #FFFFFF;
      font-weight: 900;
      font-size: 13px;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 3px 8px rgba(15, 23, 42, 0.38);
    ">${label}</div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

function createDriverDotIcon(plateOrInitial: string, isNight = false): L.DivIcon {
  const bg = isNight ? '#064E3B' : '#0F172A';
  const shadow = isNight
    ? '0 0 0 2px rgba(52, 211, 153, 0.3), 0 2px 8px rgba(0, 0, 0, 0.65)'
    : '0 2px 6px rgba(15, 23, 42, 0.35)';

  return L.divIcon({
    className: 'domicentral-driver-pin',
    html: `<div style="
      padding: 2px 6px;
      border-radius: 9999px;
      background: ${bg};
      border: 2px solid #34D399;
      color: #FFFFFF;
      font-weight: 800;
      font-size: 10px;
      white-space: nowrap;
      box-shadow: ${shadow};
    ">${plateOrInitial}</div>`,
    iconSize: [52, 22],
    iconAnchor: [26, 11],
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const activeModeRef = useRef<'pickup' | 'delivery'>(activePinMode);
  const onChangePickupRef = useRef(onChangePickup);
  const onChangeDeliveryRef = useRef(onChangeDelivery);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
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

  useEffect(() => {
    activeModeRef.current = activePinMode;
  }, [activePinMode]);

  useEffect(() => {
    onChangePickupRef.current = onChangePickup;
  }, [onChangePickup]);

  useEffect(() => {
    onChangeDeliveryRef.current = onChangeDelivery;
  }, [onChangeDelivery]);

  // Inicialización de instancia Leaflet
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const initialCenter: [number, number] = pickupCoords
      ? [pickupCoords.lat, pickupCoords.lng]
      : [DEFAULT_CITY_CENTER.lat, DEFAULT_CITY_CENTER.lng];

    const map = L.map(el, {
      center: initialCenter,
      zoom: 14,
      zoomControl: true,
    });

    const layerGroup = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = layerGroup;

    map.on('click', (evt: L.LeafletMouseEvent) => {
      const clicked = {
        lat: Math.round(evt.latlng.lat * 100000) / 100000,
        lng: Math.round(evt.latlng.lng * 100000) / 100000,
      };
      if (activeModeRef.current === 'pickup') {
        onChangePickupRef.current(clicked);
      } else {
        onChangeDeliveryRef.current(clicked);
      }
    });

    const invalidateTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      window.clearTimeout(invalidateTimer);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      tileLayerRef.current = null;
    };
    // Solo se monta una vez en cliente; las capas se sincronizan en los efectos inferiores
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Aplicar capa CARTO HD Día / Noche sin recrear el mapa
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    const cfg = TILE_LAYERS[mapTheme];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      subdomains: 'abcd',
      maxZoom: cfg.maxZoom,
    }).addTo(map);

    try {
      window.localStorage.setItem(MAP_THEME_STORAGE_KEY, mapTheme);
    } catch {
      // Ignorar si localStorage no está disponible
    }
  }, [mapTheme]);

  // Sincronización de marcadores de recogida, entrega y repartidores conectados
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    // Repartidores conectados con GPS válido
    onlineDrivers.forEach((driver) => {
      if (
        driver.is_online &&
        typeof driver.last_lat === 'number' &&
        Number.isFinite(driver.last_lat) &&
        typeof driver.last_lng === 'number' &&
        Number.isFinite(driver.last_lng)
      ) {
        const tag = driver.vehicle_plate || driver.full_name.split(' ')[0] || 'Moto';
        const marker = L.marker([driver.last_lat, driver.last_lng], {
          icon: createDriverDotIcon(tag, mapTheme === 'night'),
          interactive: true,
        });
        marker.bindTooltip(`${driver.full_name} (${driver.vehicle_plate || 'Sin placa'})`, {
          direction: 'top',
        });
        marker.addTo(group);
      }
    });

    if (pickupCoords) {
      const pickupMarker = L.marker([pickupCoords.lat, pickupCoords.lng], {
        icon: createPinIcon('R', '#059669', '#FFFFFF'),
      });
      pickupMarker.bindTooltip('Punto de Recogida (R)', { direction: 'top' });
      pickupMarker.addTo(group);
    }

    if (deliveryCoords) {
      const deliveryMarker = L.marker([deliveryCoords.lat, deliveryCoords.lng], {
        icon: createPinIcon('E', '#D97706', '#FFFFFF'),
      });
      deliveryMarker.bindTooltip('Punto de Entrega (E)', { direction: 'top' });
      deliveryMarker.addTo(group);
    }

    if (pickupCoords && deliveryCoords) {
      L.polyline(
        [
          [pickupCoords.lat, pickupCoords.lng],
          [deliveryCoords.lat, deliveryCoords.lng],
        ],
        {
          color: mapTheme === 'night' ? '#34D399' : '#059669',
          weight: 3.5,
          dashArray: '6, 6',
        }
      ).addTo(group);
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
      mapRef.current.setView([coords.lat, coords.lng], 14);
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
          mapRef.current.setView([coords.lat, coords.lng], 15);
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
            <LocateFixed className={`w-3.5 h-3.5 ${locating ? 'animate-spin' : ''}`} />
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
            onClick={() => setMapTheme((prev) => (prev === 'day' ? 'night' : 'day'))}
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
          {activePinMode === 'pickup' ? 'Pin de Recogida (R)' : 'Pin de Entrega (E)'}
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
        ref={containerRef}
        className={`w-full h-56 sm:h-64 rounded-xl border-2 overflow-hidden ${
          mapTheme === 'night'
            ? 'border-slate-700 bg-slate-900'
            : 'border-slate-300 bg-slate-200'
        }`}
        aria-label="Mapa interactivo de recogida y entrega"
      />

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
