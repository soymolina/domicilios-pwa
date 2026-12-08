'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  Bike,
  CheckCircle2,
  Clock,
  Radio,
  X,
} from 'lucide-react';
import type {
  DispatchAlert,
  Order,
  OrderOffer,
  Profile,
} from '@/types/database';
import {
  dismissDispatchAlert,
  getDispatchAlerts,
  getDrivers,
  getOffers,
  getOrders,
  subscribeRealtime,
  tickNearestOffers,
} from '@/lib/dataService';
import {
  formatColombiaTime,
  formatCOP,
  getTodayColombiaDateKey,
  toColombiaDateKey,
} from '@/lib/format';
import { NewOrderForm } from '@/components/admin/NewOrderForm';
import { OrdersLiveMonitor } from '@/components/admin/OrdersLiveMonitor';
import { DriversRealtimePanel } from '@/components/admin/DriversRealtimePanel';

export default function AdminCentralPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [drivers, setDrivers] = useState<Profile[]>([]);
  const [offers, setOffers] = useState<OrderOffer[]>([]);
  const [alerts, setAlerts] = useState<DispatchAlert[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const loadAll = useCallback(async () => {
    const [ordersList, driversList, offersList, alertsList] = await Promise.all([
      getOrders(),
      getDrivers(),
      getOffers(),
      getDispatchAlerts(),
    ]);
    setOrders(ordersList);
    setDrivers(driversList);
    setOffers(offersList);
    setAlerts(alertsList);
  }, []);

  useEffect(() => {
    let active = true;

    Promise.all([
      getOrders(),
      getDrivers(),
      getOffers(),
      getDispatchAlerts(),
    ]).then(([ordersList, driversList, offersList, alertsList]) => {
      if (!active) return;
      setOrders(ordersList);
      setDrivers(driversList);
      setOffers(offersList);
      setAlerts(alertsList);
    });

    const unsubscribe = subscribeRealtime(() => {
      if (!active) return;
      void loadAll();
    });

    // Motor periódico cada 2s para expirar/rotar ofertas de 25s en modo "El más cercano"
    const dispatchTickInterval = window.setInterval(() => {
      if (!active) return;
      tickNearestOffers()
        .then(() => {
          if (active) {
            void loadAll();
          }
        })
        .catch(() => {
          // Ignorar errores transitorios
        });
    }, 2000);

    // Reloj de 1s para contadores en tiempo real (espera >= 120s y ventana 25s)
    const clockInterval = window.setInterval(() => {
      if (!active) return;
      setNowMs(Date.now());
    }, 1000);

    return () => {
      active = false;
      unsubscribe();
      window.clearInterval(dispatchTickInterval);
      window.clearInterval(clockInterval);
    };
  }, [loadAll]);

  const handleDismissAlert = async (alertId: string) => {
    await dismissDispatchAlert(alertId);
    await loadAll();
  };

  const todayKey = getTodayColombiaDateKey();
  const pendingOrders = orders.filter((o) => o.status === 'pending');
  const inProgressOrders = orders.filter(
    (o) => o.status === 'accepted' || o.status === 'picked_up'
  );
  const deliveredToday = orders.filter(
    (o) =>
      o.status === 'delivered' &&
      toColombiaDateKey(o.delivered_at || o.created_at) === todayKey
  );
  const todayFeesTotal = deliveredToday.reduce(
    (acc, o) => acc + (o.delivery_fee || 0),
    0
  );

  const busyDriverIds = new Set(
    inProgressOrders.map((o) => o.driver_id).filter(Boolean) as string[]
  );
  const availableDriversCount = drivers.filter(
    (d) => d.is_online && !busyDriverIds.has(d.id)
  ).length;

  const overdueCount = pendingOrders.filter(
    (o) => Math.floor((nowMs - new Date(o.created_at).getTime()) / 1000) >= 120
  ).length;

  return (
    <div className="space-y-5">
      {/* Banner de Alertas de Despacho en Tiempo Real */}
      {alerts.length > 0 && (
        <section
          aria-label="Alertas de despacho en tiempo real"
          className="space-y-2"
        >
          {alerts.map((alert) => (
            <div
              key={alert.id}
              role="alert"
              className="rounded-2xl bg-amber-50 border-2 border-[#D97706] p-3.5 sm:p-4 shadow-xs flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#D97706] text-white flex items-center justify-center shrink-0">
                  <BellRing className="w-5 h-5" />
                </div>
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-[#92400E]">
                      Alerta Automática de Despacho
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#0F172A] text-white font-mono text-xs font-extrabold">
                      {alert.order_code}
                    </span>
                    <span className="text-xs font-semibold text-slate-600">
                      {formatColombiaTime(alert.created_at)}
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm font-extrabold text-[#0F172A]">
                    {alert.message}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleDismissAlert(alert.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-amber-100 border border-amber-400 text-xs font-extrabold text-[#78350F] shrink-0 cursor-pointer transition-colors"
                aria-label={`Descartar alerta del pedido ${alert.order_code}`}
              >
                <X className="w-3.5 h-3.5" />
                <span>Descartar</span>
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Tarjetas de Resumen Rápido en Vivo */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div
          className={`rounded-2xl border-2 p-3.5 bg-white ${
            overdueCount > 0 ? 'border-[#DC2626] bg-red-50/50' : 'border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase text-slate-600">
              Buscando Moto
            </span>
            {overdueCount > 0 ? (
              <AlertTriangle className="w-4 h-4 text-[#DC2626]" />
            ) : (
              <Clock className="w-4 h-4 text-amber-600" />
            )}
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`text-2xl font-black ${
                overdueCount > 0 ? 'text-[#DC2626]' : 'text-[#0F172A]'
              }`}
            >
              {pendingOrders.length}
            </span>
            {overdueCount > 0 && (
              <span className="text-xs font-extrabold text-[#DC2626]">
                ({overdueCount} &gt; 2 min)
              </span>
            )}
          </div>
        </div>

        <div className="rounded-2xl border-2 border-slate-200 bg-white p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase text-slate-600">
              Pedidos en Curso
            </span>
            <Radio className="w-4 h-4 text-[#059669]" />
          </div>
          <div className="mt-1 text-2xl font-black text-[#0F172A]">
            {inProgressOrders.length}
          </div>
        </div>

        <div className="rounded-2xl border-2 border-slate-200 bg-white p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase text-slate-600">
              Motos Disponibles
            </span>
            <Bike className="w-4 h-4 text-[#059669]" />
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-2xl font-black text-[#059669]">
              {availableDriversCount}
            </span>
            <span className="text-xs font-bold text-slate-600">
              de {drivers.length}
            </span>
          </div>
        </div>

        <Link
          href="/admin/finances"
          className="rounded-2xl border-2 border-emerald-300 bg-emerald-50/60 hover:bg-emerald-50 p-3.5 transition-colors block"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase text-[#065F46]">
              Entregados Hoy
            </span>
            <CheckCircle2 className="w-4 h-4 text-[#059669]" />
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-1">
            <span className="text-xl sm:text-2xl font-black text-[#0F172A]">
              {formatCOP(todayFeesTotal)}
            </span>
            <span className="inline-flex items-center gap-0.5 text-xs font-extrabold text-[#059669]">
              {deliveredToday.length} dom.
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </Link>
      </section>

      {/* Grid Principal: Izquierda Nuevo Pedido / Derecha Monitor + Repartidores */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5">
          <NewOrderForm drivers={drivers} onOrderCreated={() => void loadAll()} />
        </div>

        <div className="lg:col-span-7 space-y-5">
          <OrdersLiveMonitor
            orders={orders}
            drivers={drivers}
            offers={offers}
            nowMs={nowMs}
            onActionCompleted={() => void loadAll()}
          />

          <DriversRealtimePanel
            drivers={drivers}
            orders={orders}
            onChanged={() => void loadAll()}
          />
        </div>
      </div>
    </div>
  );
}
