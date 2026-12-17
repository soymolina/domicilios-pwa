'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Bike,
  Crosshair,
  Flame,
  MapPin,
  Navigation,
  Radio,
  Users,
} from 'lucide-react';
import type { Order, Profile } from '@/types/database';
import { getDrivers, getOrders, subscribeRealtime } from '@/lib/dataService';
import { formatColombiaTime } from '@/lib/format';
import { filterOrdersForHeatmap, type HeatmapRange } from '@/lib/mapConfig';

const AdminLiveFleetMap = dynamic(
  () => import('@/components/admin/AdminLiveFleetMap'),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full min-h-[480px] rounded-2xl border-2 border-slate-300 bg-slate-100 flex items-center justify-center text-sm font-extrabold text-slate-600">
        Cargando mapa en vivo de la flota...
      </div>
    ),
  }
);

const HEATMAP_RANGES: Array<{ id: HeatmapRange; label: string }> = [
  { id: '2h', label: '2h' },
  { id: 'today', label: 'Hoy' },
  { id: '7d', label: '7 días' },
  { id: 'all', label: 'Todo' },
];

export default function AdminLiveMapPage() {
  const [drivers, setDrivers] = useState<Profile[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [followedDriverId, setFollowedDriverId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('driver');
  });
  const [showHeatmap, setShowHeatmap] = useState<boolean>(false);
  const [heatmapRange, setHeatmapRange] = useState<HeatmapRange>('7d');

  const loadAll = useCallback(async () => {
    const [driversList, ordersList] = await Promise.all([
      getDrivers(),
      getOrders(),
    ]);
    setDrivers(driversList);
    setOrders(ordersList);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([getDrivers(), getOrders()]).then(([driversList, ordersList]) => {
      if (!active) return;
      setDrivers(driversList);
      setOrders(ordersList);
    });

    const unsubscribe = subscribeRealtime(() => {
      if (!active) return;
      void loadAll();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [loadAll]);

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

  const sortedDrivers = useMemo(() => {
    return [...drivers].sort((a, b) => {
      const rank = (d: Profile) => {
        if (activeOrdersByDriver.has(d.id)) return 0;
        if (d.is_online && d.is_active !== false) return 1;
        return 2;
      };
      return rank(a) - rank(b);
    });
  }, [drivers, activeOrdersByDriver]);

  const availableCount = drivers.filter(
    (d) =>
      d.is_online && d.is_active !== false && !activeOrdersByDriver.has(d.id)
  ).length;
  const busyCount = drivers.filter((d) =>
    activeOrdersByDriver.has(d.id)
  ).length;
  const heatmapOrdersCount = useMemo(
    () => filterOrdersForHeatmap(orders, heatmapRange).length,
    [orders, heatmapRange]
  );

  return (
    <div className="flex-1 flex flex-col gap-2.5">
      {/* Barra superior compacta de resumen y zonas de alta demanda */}
      <section className="rounded-2xl border-2 border-slate-300 bg-white px-4 py-3 shadow-xs flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-[#0F172A] text-white flex items-center justify-center shrink-0">
              <Radio className="w-4 h-4 text-emerald-400" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-black text-[#0F172A] leading-tight">
                Mapa de Flota y Zonas en Vivo
              </h1>
              <p className="text-xs font-semibold text-slate-600">
                Seguimiento GPS en tiempo real y sectores con mayor demanda
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs font-extrabold">
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[#065F46]">
              <Bike className="w-3.5 h-3.5 text-[#059669]" />
              {availableCount} Disponibles
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-1 text-[#92400E]">
              <Navigation className="w-3.5 h-3.5 text-[#D97706]" />
              {busyCount} En servicio
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1 text-slate-800">
              <MapPin className="w-3.5 h-3.5 text-slate-600" />
              {heatmapOrdersCount} Pedidos con GPS
            </span>
          </div>
        </div>

        {/* Control de Mapa de Calor (Zonas de alta demanda) */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowHeatmap((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-xl border-2 px-3 py-2 text-xs sm:text-sm font-black cursor-pointer transition-colors ${
              showHeatmap
                ? 'border-orange-500 bg-orange-50 text-orange-950 shadow-xs'
                : 'border-slate-300 bg-white hover:bg-slate-100 text-slate-900'
            }`}
          >
            <Flame
              className={`w-4 h-4 ${
                showHeatmap ? 'text-orange-600' : 'text-slate-600'
              }`}
            />
            Zonas de alta demanda
          </button>

          {showHeatmap && (
            <div
              role="group"
              aria-label="Rango de tiempo para zonas de demanda"
              className="inline-flex items-center rounded-xl border-2 border-slate-300 bg-slate-50 p-0.5"
            >
              {HEATMAP_RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setHeatmapRange(r.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                    heatmapRange === r.id
                      ? 'bg-[#0F172A] text-white'
                      : 'text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Grid: Lista de repartidores + Mapa en Vivo */}
      <div className="flex-1 flex flex-col lg:flex-row gap-3 min-h-[500px]">
        <aside className="w-full lg:w-80 shrink-0 rounded-2xl border-2 border-slate-300 bg-white p-3 shadow-xs flex flex-col gap-2.5 lg:h-[calc(100vh-195px)]">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-[#059669]" />
              Repartidores ({drivers.length})
            </h2>
            {followedDriverId && (
              <button
                type="button"
                onClick={() => setFollowedDriverId(null)}
                className="text-xs font-extrabold text-[#059669] hover:underline cursor-pointer"
              >
                Dejar de seguir
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
            {sortedDrivers.map((driver) => {
              const activeOrd = activeOrdersByDriver.get(driver.id);
              const isBusy = Boolean(activeOrd);
              const isOnline = driver.is_online && driver.is_active !== false;
              const isFollowed = followedDriverId === driver.id;
              const hasCoords =
                typeof driver.last_lat === 'number' &&
                Number.isFinite(driver.last_lat) &&
                typeof driver.last_lng === 'number' &&
                Number.isFinite(driver.last_lng);

              return (
                <div
                  key={driver.id}
                  className={`rounded-xl border-2 p-2.5 space-y-2 transition-colors ${
                    isFollowed
                      ? 'border-[#059669] bg-emerald-50/70'
                      : 'border-slate-200 bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-black text-[#0F172A] truncate">
                        {driver.full_name}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        {driver.vehicle_plate && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 font-mono text-[10px] font-black text-slate-900">
                            {driver.vehicle_plate}
                          </span>
                        )}
                        <span
                          className={`text-[11px] font-extrabold ${
                            isBusy
                              ? 'text-[#B45309]'
                              : isOnline
                                ? 'text-[#059669]'
                                : 'text-slate-500'
                          }`}
                        >
                          {isBusy
                            ? `En curso ${activeOrd?.order_code}${
                                !driver.is_online && driver.is_active !== false
                                  ? ' · Off al terminar'
                                  : ''
                              }`
                            : isOnline
                              ? '● Conectado'
                              : '○ Desconectado'}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={!hasCoords}
                      onClick={() =>
                        setFollowedDriverId(isFollowed ? null : driver.id)
                      }
                      className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-extrabold shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors ${
                        isFollowed
                          ? 'bg-[#0F172A] text-white'
                          : 'bg-[#059669] hover:bg-[#047857] text-white'
                      }`}
                    >
                      <Crosshair className="w-3.5 h-3.5" />
                      {isFollowed ? 'Siguiendo' : 'Seguir'}
                    </button>
                  </div>

                  <p className="text-[11px] font-semibold text-slate-600">
                    {hasCoords
                      ? `Último GPS: ${formatColombiaTime(driver.last_location_at)} (${driver.last_lat?.toFixed(4)}, ${driver.last_lng?.toFixed(4)})`
                      : 'Sin reporte GPS aún'}
                  </p>
                </div>
              );
            })}
          </div>
        </aside>

        <div className="flex-1 min-h-[480px] lg:h-[calc(100vh-195px)]">
          <AdminLiveFleetMap
            drivers={drivers}
            orders={orders}
            followedDriverId={followedDriverId}
            onSelectDriver={setFollowedDriverId}
            showHeatmap={showHeatmap}
            heatmapRange={heatmapRange}
          />
        </div>
      </div>
    </div>
  );
}
