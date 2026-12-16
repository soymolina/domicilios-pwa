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
  DriverActivityMap,
  DriverDisconnectReason,
  InactivityDisconnectConfig,
  Order,
  OrderIntegrityMap,
  OrderOffer,
  Profile,
} from '@/types/database';
import {
  checkAndDisconnectInactiveDrivers,
  DEFAULT_INACTIVITY_CONFIG,
  disconnectDriverByAdmin,
  dismissDispatchAlert,
  getDispatchAlerts,
  getDriverActivityMap,
  getDriverEmailsForAdmin,
  getDrivers,
  getInactivityDisconnectConfig,
  getOffers,
  getOrderIntegrityMap,
  getOrders,
  saveInactivityDisconnectConfig,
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
  const [inactivityConfig, setInactivityConfig] =
    useState<InactivityDisconnectConfig>(() => ({ ...DEFAULT_INACTIVITY_CONFIG }));
  const [activityMap, setActivityMap] = useState<DriverActivityMap>({});
  const [orderIntegrityMap, setOrderIntegrityMap] =
    useState<OrderIntegrityMap>({});
  const [driverEmailsById, setDriverEmailsById] = useState<
    Record<string, string>
  >({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const refreshDriverEmails = useCallback(async () => {
    const emails = await getDriverEmailsForAdmin();
    if (Object.keys(emails).length > 0) {
      setDriverEmailsById(emails);
    }
  }, []);

  const loadAll = useCallback(async () => {
    const [
      ordersList,
      driversList,
      offersList,
      alertsList,
      cfg,
      actMap,
      integrityMap,
    ] = await Promise.all([
      getOrders(),
      getDrivers(),
      getOffers(),
      getDispatchAlerts(),
      getInactivityDisconnectConfig(),
      getDriverActivityMap(),
      getOrderIntegrityMap(),
    ]);
    setOrders(ordersList);
    setDrivers(driversList);
    setOffers(offersList);
    setAlerts(alertsList);
    setInactivityConfig(cfg);
    setActivityMap(actMap);
    setOrderIntegrityMap(integrityMap);
  }, []);

  useEffect(() => {
    let active = true;
    let inactivityCheckBusy = false;

    Promise.all([
      getOrders(),
      getDrivers(),
      getOffers(),
      getDispatchAlerts(),
      getInactivityDisconnectConfig(),
      getDriverActivityMap(),
      getOrderIntegrityMap(),
      getDriverEmailsForAdmin(),
    ]).then(
      ([
        ordersList,
        driversList,
        offersList,
        alertsList,
        cfg,
        actMap,
        integrityMap,
        emails,
      ]) => {
        if (!active) return;
        setOrders(ordersList);
        setDrivers(driversList);
        setOffers(offersList);
        setAlerts(alertsList);
        setInactivityConfig(cfg);
        setActivityMap(actMap);
        setOrderIntegrityMap(integrityMap);
        if (Object.keys(emails).length > 0) {
          setDriverEmailsById(emails);
        }
      }
    );

    const unsubscribe = subscribeRealtime(() => {
      if (!active) return;
      void loadAll();
    });

    // Motor periódico cada 2s para expirar/rotar ofertas en modo "El más cercano"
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

    // Chequeo automático de repartidores inactivos (2h sin tomar pedidos) cada 30s
    const inactivityInterval = window.setInterval(() => {
      if (!active || inactivityCheckBusy) return;
      inactivityCheckBusy = true;
      void checkAndDisconnectInactiveDrivers('auto')
        .then((res) => {
          if (!active) return;
          setActivityMap(res.activityMap);
          if (res.count > 0) {
            void loadAll();
          }
        })
        .catch(() => {
          // Ignorar errores transitorios
        })
        .finally(() => {
          inactivityCheckBusy = false;
        });
    }, 30_000);

    // Reloj de 1s para contadores en tiempo real (espera >= 120s, ventana 30s e inactividad)
    const clockInterval = window.setInterval(() => {
      if (!active) return;
      setNowMs(Date.now());
    }, 1000);

    return () => {
      active = false;
      unsubscribe();
      window.clearInterval(dispatchTickInterval);
      window.clearInterval(inactivityInterval);
      window.clearInterval(clockInterval);
    };
  }, [loadAll]);

  const handleDismissAlert = async (alertId: string) => {
    await dismissDispatchAlert(alertId);
    await loadAll();
  };

  const handleToggleAutoInactivity = async () => {
    const saved = await saveInactivityDisconnectConfig({
      auto_enabled: !inactivityConfig.auto_enabled,
      timeout_minutes: inactivityConfig.timeout_minutes,
    });
    setInactivityConfig(saved);
  };

  const handleDisconnectDriver = async (
    driverId: string,
    reason: DriverDisconnectReason = 'manual_admin'
  ) => {
    await disconnectDriverByAdmin(driverId, reason);
    await loadAll();
  };

  const handleDisconnectInactiveBatch = async (): Promise<number> => {
    const res = await checkAndDisconnectInactiveDrivers('manual_batch');
    setActivityMap(res.activityMap);
    await loadAll();
    return res.count;
  };

  const handleCredentialsUpdated = (updated: {
    driverId: string;
    email: string | null;
  }) => {
    if (updated.email) {
      setDriverEmailsById((prev) => ({
        ...prev,
        [updated.driverId]: updated.email as string,
      }));
    }
    void loadAll();
    void refreshDriverEmails();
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
    (d) => d.is_active && d.is_online && !busyDriverIds.has(d.id)
  ).length;

  const overdueCount = pendingOrders.filter(
    (o) => Math.floor((nowMs - new Date(o.created_at).getTime()) / 1000) >= 120
  ).length;

  return (
    <div className="flex-1 flex flex-col gap-2.5">
      {/* Banner de Alertas de Despacho en Tiempo Real */}
      {alerts.length > 0 && (
        <section
          aria-label="Alertas de despacho en tiempo real"
          className="space-y-1.5"
        >
          {alerts.map((alert) => (
            <div
              key={alert.id}
              role="alert"
              className="rounded-xl bg-amber-50 border-2 border-[#D97706] px-3.5 py-2.5 shadow-xs flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#D97706] text-white flex items-center justify-center shrink-0">
                  <BellRing className="w-4 h-4" />
                </div>
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-black uppercase tracking-wider text-[#92400E]">
                      Alerta Automática de Despacho
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#0F172A] text-white font-mono text-xs font-extrabold">
                      {alert.order_code}
                    </span>
                    <span className="text-xs font-semibold text-slate-600">
                      {formatColombiaTime(alert.created_at)}
                    </span>
                  </div>
                  <p className="text-xs font-extrabold text-[#0F172A]">
                    {alert.message}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleDismissAlert(alert.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-amber-100 border border-amber-400 text-xs font-extrabold text-[#78350F] shrink-0 cursor-pointer transition-colors"
                aria-label={`Descartar alerta del pedido ${alert.order_code}`}
              >
                <X className="w-3.5 h-3.5" />
                <span>Descartar</span>
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Franja compacta de Resumen Rápido en Vivo */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 shrink-0">
        <div
          className={`rounded-xl border-2 px-3 py-2 bg-white flex items-center justify-between gap-2 ${
            overdueCount > 0 ? 'border-[#DC2626] bg-red-50/50' : 'border-slate-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {overdueCount > 0 ? (
              <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
            ) : (
              <Clock className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span className="text-xs font-extrabold uppercase text-slate-600 truncate">
              Buscando Moto
            </span>
          </div>
          <div className="flex items-baseline gap-1.5 shrink-0">
            <span
              className={`text-xl font-black ${
                overdueCount > 0 ? 'text-[#DC2626]' : 'text-[#0F172A]'
              }`}
            >
              {pendingOrders.length}
            </span>
            {overdueCount > 0 && (
              <span className="text-[11px] font-extrabold text-[#DC2626]">
                ({overdueCount} &gt; 2m)
              </span>
            )}
          </div>
        </div>

        <div className="rounded-xl border-2 border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Radio className="w-4 h-4 text-[#059669] shrink-0" />
            <span className="text-xs font-extrabold uppercase text-slate-600 truncate">
              En Curso
            </span>
          </div>
          <span className="text-xl font-black text-[#0F172A] shrink-0">
            {inProgressOrders.length}
          </span>
        </div>

        <div className="rounded-xl border-2 border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Bike className="w-4 h-4 text-[#059669] shrink-0" />
            <span className="text-xs font-extrabold uppercase text-slate-600 truncate">
              Motos Disp.
            </span>
          </div>
          <div className="flex items-baseline gap-1 shrink-0">
            <span className="text-xl font-black text-[#059669]">
              {availableDriversCount}
            </span>
            <span className="text-xs font-bold text-slate-600">
              /{drivers.length}
            </span>
          </div>
        </div>

        <Link
          href="/admin/finances"
          className="rounded-xl border-2 border-emerald-300 bg-emerald-50/60 hover:bg-emerald-50 px-3 py-2 flex items-center justify-between gap-2 transition-colors"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
            <span className="text-xs font-extrabold uppercase text-[#065F46] truncate">
              Hoy ({deliveredToday.length})
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-lg font-black text-[#0F172A]">
              {formatCOP(todayFeesTotal)}
            </span>
            <ArrowRight className="w-3.5 h-3.5 text-[#059669]" />
          </div>
        </Link>
      </section>

      {/* Grid Principal 3 Columnas Full-Width & Full-Height */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch xl:min-h-[calc(100vh-134px)]">
        <div className="lg:col-span-6 xl:col-span-5 flex flex-col xl:h-[calc(100vh-134px)]">
          <NewOrderForm drivers={drivers} onOrderCreated={() => void loadAll()} />
        </div>

        <div className="lg:col-span-6 xl:col-span-4 flex flex-col xl:h-[calc(100vh-134px)]">
          <OrdersLiveMonitor
            orders={orders}
            drivers={drivers}
            offers={offers}
            nowMs={nowMs}
            orderIntegrityMap={orderIntegrityMap}
            onActionCompleted={() => void loadAll()}
          />
        </div>

        <div className="lg:col-span-12 xl:col-span-3 flex flex-col xl:h-[calc(100vh-134px)]">
          <DriversRealtimePanel
            drivers={drivers}
            orders={orders}
            nowMs={nowMs}
            inactivityConfig={inactivityConfig}
            activityMap={activityMap}
            driverEmailsById={driverEmailsById}
            onToggleAutoInactivity={handleToggleAutoInactivity}
            onDisconnectDriver={handleDisconnectDriver}
            onDisconnectInactiveBatch={handleDisconnectInactiveBatch}
            onCredentialsUpdated={handleCredentialsUpdated}
            onChanged={() => {
              void loadAll();
              void refreshDriverEmails();
            }}
          />
        </div>
      </div>
    </div>
  );
}
