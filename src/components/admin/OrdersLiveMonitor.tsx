'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Bike,
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type {
  Order,
  OrderIntegrityMap,
  OrderOffer,
  Profile,
} from '@/types/database';
import {
  cancelOrder,
  reassignOrder,
  releaseOrder,
  updateOrderStatus,
} from '@/lib/dataService';
import {
  buildGoogleMapsNavUrl,
  buildWhatsAppUrl,
  formatColombiaTime,
  formatCOP,
  getTodayColombiaDateKey,
  toColombiaDateKey,
} from '@/lib/format';
import { haversineDistanceKm } from '@/lib/geo';
import {
  analyzeOrderSuspicion,
  formatDistanceMeters,
  formatDurationShort,
} from '@/lib/orderIntegrity';

type MonitorTab = 'pending' | 'active' | 'delivered_today' | 'cancelled';

interface OrdersLiveMonitorProps {
  orders: Order[];
  drivers: Profile[];
  offers: OrderOffer[];
  nowMs: number;
  orderIntegrityMap?: OrderIntegrityMap;
  onActionCompleted?: () => void;
}

function formatElapsedDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${String(remMins).padStart(2, '0')}m`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function paymentLabel(method: Order['payment_method']): string {
  if (method === 'efectivo') return 'Efectivo';
  if (method === 'transferencia') return 'Transferencia';
  return 'Ya pagado';
}

export function OrdersLiveMonitor({
  orders,
  drivers,
  offers,
  nowMs,
  orderIntegrityMap = {},
  onActionCompleted,
}: OrdersLiveMonitorProps) {
  const [activeTab, setActiveTab] = useState<MonitorTab>('pending');
  const [selectedDriversByOrder, setSelectedDriversByOrder] = useState<
    Record<string, string>
  >({});
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const todayKey = getTodayColombiaDateKey();
  const driversById = new Map(drivers.map((d) => [d.id, d]));

  const pendingOrders = orders.filter((o) => o.status === 'pending');
  const activeOrders = orders.filter(
    (o) => o.status === 'accepted' || o.status === 'picked_up'
  );
  const deliveredTodayOrders = orders.filter(
    (o) =>
      o.status === 'delivered' &&
      toColombiaDateKey(o.delivered_at || o.created_at) === todayKey
  );
  const cancelledOrders = orders.filter((o) => o.status === 'cancelled');

  const overduePendingCount = pendingOrders.filter((o) => {
    const elapsedSec = Math.floor(
      (nowMs - new Date(o.created_at).getTime()) / 1000
    );
    return elapsedSec >= 120;
  }).length;

  const suspiciousTodayOrders = deliveredTodayOrders.filter(
    (o) => analyzeOrderSuspicion(o, orderIntegrityMap[o.id]).isSuspicious
  );

  const displayedOrders =
    activeTab === 'pending'
      ? pendingOrders
      : activeTab === 'active'
      ? activeOrders
      : activeTab === 'delivered_today'
      ? deliveredTodayOrders
      : cancelledOrders;

  const showToast = (msg: string) => {
    setActionFeedback(msg);
    window.setTimeout(() => {
      setActionFeedback((curr) => (curr === msg ? null : curr));
    }, 3500);
  };

  const handleCancel = async (order: Order) => {
    setBusyOrderId(order.id);
    try {
      await cancelOrder(order.id);
      showToast(`Pedido ${order.order_code} cancelado.`);
      onActionCompleted?.();
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleRelease = async (order: Order) => {
    setBusyOrderId(order.id);
    try {
      await releaseOrder(order.id);
      showToast(
        `Pedido ${order.order_code} liberado a Buscando repartidor (Modo Libre).`
      );
      onActionCompleted?.();
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleReassign = async (order: Order) => {
    const chosenDriverId =
      selectedDriversByOrder[order.id] ||
      drivers.find((d) => d.id !== order.driver_id)?.id ||
      drivers[0]?.id;

    if (!chosenDriverId) return;

    setBusyOrderId(order.id);
    try {
      await reassignOrder(order.id, chosenDriverId);
      const targetDriver = driversById.get(chosenDriverId);
      showToast(
        `Pedido ${order.order_code} asignado a ${
          targetDriver?.full_name || 'repartidor'
        }.`
      );
      onActionCompleted?.();
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleForceStep = async (
    order: Order,
    targetStatus: 'picked_up' | 'delivered'
  ) => {
    const stepQuestion =
      targetStatus === 'picked_up'
        ? `¿Confirmar manualmente que el pedido ${order.order_code} ya fue RECOGIDO (omitiendo geocerca GPS)?`
        : `¿Confirmar manualmente que el pedido ${order.order_code} ya fue ENTREGADO (omitiendo geocerca GPS)?`;

    if (typeof window !== 'undefined' && !window.confirm(stepQuestion)) {
      return;
    }

    setBusyOrderId(order.id);
    try {
      await updateOrderStatus(order.id, targetStatus, { forceByAdmin: true });
      showToast(
        targetStatus === 'picked_up'
          ? `Pedido ${order.order_code} marcado como RECOGIDO por central.`
          : `Pedido ${order.order_code} marcado como ENTREGADO por central.`
      );
      onActionCompleted?.();
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'No fue posible confirmar manualmente este pedido.'
      );
    } finally {
      setBusyOrderId(null);
    }
  };

  return (
    <section className="bg-white border-2 border-slate-300 rounded-2xl p-4 shadow-xs flex flex-col h-full gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-100 pb-2.5 shrink-0">
        <div>
          <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A]">
            Monitor de Pedidos en Vivo
          </h2>
          <p className="text-[11px] font-semibold text-slate-600">
            Espera (alerta roja a los 2 min), cercanía 25s y alertas GPS
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {suspiciousTodayOrders.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('delivered_today')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-100 hover:bg-amber-200 border border-amber-500 text-[#92400E] text-xs font-black cursor-pointer transition-colors"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-[#D97706]" />
              {suspiciousTodayOrders.length}{' '}
              {suspiciousTodayOrders.length === 1
                ? 'entrega sospechosa hoy'
                : 'entregas sospechosas hoy'}
            </button>
          )}

          {overduePendingCount > 0 && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#DC2626] text-white text-xs font-black animate-pulse">
              <AlertTriangle className="w-3.5 h-3.5" />
              {overduePendingCount}{' '}
              {overduePendingCount === 1
                ? 'pedido supera 2 min'
                : 'pedidos superan 2 min'}
            </span>
          )}
        </div>
      </div>

      {/* Pestañas filtrables con contadores */}
      <div
        role="tablist"
        aria-label="Filtros del monitor de pedidos"
        className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4 gap-1.5 shrink-0"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pending'}
          onClick={() => setActiveTab('pending')}
          className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border-2 text-xs font-extrabold cursor-pointer transition-colors ${
            activeTab === 'pending'
              ? overduePendingCount > 0
                ? 'bg-[#DC2626] text-white border-[#DC2626]'
                : 'bg-[#0F172A] text-white border-[#0F172A]'
              : overduePendingCount > 0
              ? 'bg-red-50 text-[#991B1B] border-red-400 hover:bg-red-100'
              : 'bg-slate-50 text-slate-800 border-slate-300 hover:bg-slate-100'
          }`}
        >
          <span className="truncate">Buscando</span>
          <span
            className={`px-2 py-0.5 rounded-full text-xs font-black ${
              activeTab === 'pending'
                ? 'bg-white/20 text-white'
                : overduePendingCount > 0
                ? 'bg-[#DC2626] text-white'
                : 'bg-slate-200 text-[#0F172A]'
            }`}
          >
            {pendingOrders.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'active'}
          onClick={() => setActiveTab('active')}
          className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border-2 text-xs font-extrabold cursor-pointer transition-colors ${
            activeTab === 'active'
              ? 'bg-[#0F172A] text-white border-[#0F172A]'
              : 'bg-slate-50 text-slate-800 border-slate-300 hover:bg-slate-100'
          }`}
        >
          <span className="truncate">En curso</span>
          <span
            className={`px-2 py-0.5 rounded-full text-xs font-black ${
              activeTab === 'active'
                ? 'bg-emerald-500 text-white'
                : 'bg-emerald-100 text-[#065F46]'
            }`}
          >
            {activeOrders.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'delivered_today'}
          onClick={() => setActiveTab('delivered_today')}
          className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl border-2 text-xs font-extrabold cursor-pointer transition-colors ${
            activeTab === 'delivered_today'
              ? 'bg-[#0F172A] text-white border-[#0F172A]'
              : suspiciousTodayOrders.length > 0
              ? 'bg-amber-50 text-[#92400E] border-amber-400 hover:bg-amber-100'
              : 'bg-slate-50 text-slate-800 border-slate-300 hover:bg-slate-100'
          }`}
        >
          <span className="truncate">Entregados</span>
          <span className="flex items-center gap-1 shrink-0">
            {suspiciousTodayOrders.length > 0 && (
              <span
                title={`${suspiciousTodayOrders.length} entregas sospechosas`}
                className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-[#DC2626] text-white"
              >
                !{suspiciousTodayOrders.length}
              </span>
            )}
            <span
              className={`px-2 py-0.5 rounded-full text-xs font-black ${
                activeTab === 'delivered_today'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-200 text-[#0F172A]'
              }`}
            >
              {deliveredTodayOrders.length}
            </span>
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'cancelled'}
          onClick={() => setActiveTab('cancelled')}
          className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border-2 text-xs font-extrabold cursor-pointer transition-colors ${
            activeTab === 'cancelled'
              ? 'bg-[#0F172A] text-white border-[#0F172A]'
              : 'bg-slate-50 text-slate-800 border-slate-300 hover:bg-slate-100'
          }`}
        >
          <span className="truncate">Cancelados</span>
          <span
            className={`px-2 py-0.5 rounded-full text-xs font-black ${
              activeTab === 'cancelled'
                ? 'bg-white/20 text-white'
                : 'bg-slate-200 text-[#0F172A]'
            }`}
          >
            {cancelledOrders.length}
          </span>
        </button>
      </div>

      {actionFeedback && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 border-2 border-[#059669] px-3.5 py-2.5 text-xs font-extrabold text-[#065F46] flex items-center gap-2 shrink-0"
        >
          <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
          <span>{actionFeedback}</span>
        </div>
      )}

      {/* Lista de tarjetas */}
      {displayedOrders.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-1.5">
          <p className="text-sm font-extrabold text-slate-800">
            No hay pedidos en esta categoría
          </p>
          <p className="text-xs font-semibold text-slate-600">
            {activeTab === 'pending'
              ? 'Todos los pedidos publicados ya fueron atendidos.'
              : activeTab === 'active'
              ? 'Ningún repartidor tiene pedidos en curso en este momento.'
              : activeTab === 'delivered_today'
              ? 'Aún no se registran entregas completadas en la fecha de hoy.'
              : 'No hay pedidos cancelados.'}
          </p>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
          {displayedOrders.map((order) => {
            const elapsedSeconds = Math.max(
              0,
              Math.floor((nowMs - new Date(order.created_at).getTime()) / 1000)
            );
            const isOverduePending =
              order.status === 'pending' && elapsedSeconds >= 120;

            const activeOffer =
              order.status === 'pending' && order.dispatch_mode === 'nearest'
                ? offers.find(
                    (of) =>
                      of.order_id === order.id &&
                      of.status === 'offered' &&
                      new Date(of.expires_at).getTime() > nowMs
                  )
                : undefined;

            const offeredDriver = activeOffer
              ? driversById.get(activeOffer.driver_id)
              : undefined;
            const offerRemainingSec = activeOffer
              ? Math.max(
                  0,
                  Math.ceil(
                    (new Date(activeOffer.expires_at).getTime() - nowMs) / 1000
                  )
                )
              : 0;

            const assignedDriver = order.driver_id
              ? driversById.get(order.driver_id)
              : undefined;

            const approxKm =
              order.pickup_lat !== null &&
              order.pickup_lng !== null &&
              order.delivery_lat !== null &&
              order.delivery_lng !== null
                ? haversineDistanceKm(
                    order.pickup_lat,
                    order.pickup_lng,
                    order.delivery_lat,
                    order.delivery_lng
                  )
                : null;

            const defaultSelectDriver =
              selectedDriversByOrder[order.id] ??
              (drivers.find(
                (d) => d.is_active && d.is_online && d.id !== order.driver_id
              )?.id ||
                drivers.find((d) => d.is_active && d.id !== order.driver_id)
                  ?.id ||
                drivers.find((d) => d.id !== order.driver_id)?.id ||
                drivers[0]?.id ||
                '');

            const isBusy = busyOrderId === order.id;
            const audit = orderIntegrityMap[order.id];
            const suspicion = analyzeOrderSuspicion(order, audit);
            const isHighSuspicion =
              suspicion.isSuspicious && suspicion.severity === 'high';
            const isWarningSuspicion =
              suspicion.isSuspicious && suspicion.severity === 'warning';

            return (
              <article
                key={order.id}
                className={`rounded-2xl border-2 p-4 space-y-3 transition-colors ${
                  isOverduePending || isHighSuspicion
                    ? 'bg-red-50/90 border-[#DC2626] shadow-sm'
                    : isWarningSuspicion
                    ? 'bg-amber-50/75 border-amber-500 shadow-sm'
                    : order.status === 'pending'
                    ? 'bg-amber-50/40 border-amber-400'
                    : order.status === 'accepted' || order.status === 'picked_up'
                    ? 'bg-white border-emerald-400'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                {/* Encabezado de tarjeta: Código, hora, contador y tarifa */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-lg bg-[#0F172A] text-white font-mono font-black text-sm">
                        {order.order_code}
                      </span>
                      <span className="text-xs font-bold text-slate-600">
                        Creado {formatColombiaTime(order.created_at)}
                      </span>

                      {order.status === 'pending' && (
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-black ${
                            isOverduePending
                              ? 'bg-[#DC2626] text-white animate-pulse'
                              : 'bg-amber-200 text-[#78350F]'
                          }`}
                        >
                          {isOverduePending ? (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          ) : (
                            <Clock className="w-3.5 h-3.5" />
                          )}
                          Espera: {formatElapsedDuration(elapsedSeconds)}
                          {isOverduePending && ' • ¡DEMORA > 2 MIN!'}
                        </span>
                      )}

                      {order.status === 'accepted' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-blue-100 text-blue-900 border border-blue-300">
                          Aceptado • Yendo a recoger
                        </span>
                      )}

                      {order.status === 'picked_up' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-emerald-100 text-[#065F46] border border-emerald-400">
                          Recogido • En ruta de entrega
                        </span>
                      )}

                      {order.status === 'delivered' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-emerald-100 text-[#065F46] border border-emerald-300">
                          Entregado {formatColombiaTime(order.delivered_at)}
                        </span>
                      )}

                      {order.status === 'cancelled' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-slate-200 text-slate-700">
                          Cancelado
                        </span>
                      )}

                      {!suspicion.isSuspicious && suspicion.forcedByAdmin && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-slate-200 text-slate-800 border border-slate-300">
                          Confirmado manualmente por central
                        </span>
                      )}

                      {!suspicion.isSuspicious &&
                        !suspicion.forcedByAdmin &&
                        order.status === 'delivered' &&
                        audit?.delivery &&
                        !audit.delivery.gps_simulated &&
                        audit.delivery.distance_to_target_m !== null && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-50 text-[#065F46] border border-emerald-300">
                            <ShieldCheck className="w-3 h-3" />
                            GPS verificado ({formatDistanceMeters(audit.delivery.distance_to_target_m)}
                            {suspicion.totalDurationSec !== null
                              ? ` · ${formatDurationShort(suspicion.totalDurationSec)}`
                              : ''}
                            )
                          </span>
                        )}
                    </div>

                    {suspicion.isSuspicious &&
                      (order.status === 'picked_up' ||
                        order.status === 'delivered') && (
                        <div
                          role="alert"
                          className={`mt-1.5 rounded-xl border px-3 py-2 text-xs space-y-1 ${
                            isHighSuspicion
                              ? 'bg-red-100/90 border-red-400 text-[#991B1B]'
                              : 'bg-amber-100/90 border-amber-400 text-[#78350F]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 font-black">
                            <span className="inline-flex items-center gap-1.5">
                              <ShieldAlert className="w-4 h-4 shrink-0" />
                              {order.status === 'delivered'
                                ? 'Alerta: Entrega sospechosa'
                                : 'Alerta: Recogida sospechosa'}
                            </span>
                            {suspicion.totalDurationSec !== null && (
                              <span className="font-mono text-[11px]">
                                Total: {formatDurationShort(suspicion.totalDurationSec)}
                              </span>
                            )}
                          </div>
                          <ul className="list-disc pl-4 font-bold space-y-0.5">
                            {suspicion.reasons.map((reason) => (
                              <li key={reason}>{reason}</li>
                            ))}
                          </ul>
                          <p className="text-[11px] font-semibold opacity-90">
                            Tiempos: Aceptado{' '}
                            {formatColombiaTime(order.accepted_at)} &rarr; Recogido{' '}
                            {formatColombiaTime(order.picked_up_at)}
                            {order.delivered_at
                              ? ` → Entregado ${formatColombiaTime(order.delivered_at)}`
                              : ''}
                          </p>
                        </div>
                      )}

                    {/* Estado de despacho para pendientes */}
                    {order.status === 'pending' && (
                      <div className="pt-0.5">
                        {order.dispatch_mode === 'nearest' ? (
                          <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-400 text-xs font-extrabold text-[#78350F]">
                            <Navigation className="w-3.5 h-3.5 text-[#D97706]" />
                            {activeOffer && offeredDriver ? (
                              <span>
                                Ofreciendo al más cercano:{' '}
                                <strong className="text-[#0F172A]">
                                  {offeredDriver.full_name}
                                  {offeredDriver.vehicle_plate
                                    ? ` (${offeredDriver.vehicle_plate})`
                                    : ''}
                                </strong>{' '}
                                —{' '}
                                <span className="px-1.5 py-0.5 rounded bg-[#0F172A] text-white font-mono">
                                  {offerRemainingSec}s
                                </span>{' '}
                                restantes
                              </span>
                            ) : (
                              <span>
                                Modo El más cercano • Buscando siguiente repartidor con GPS...
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-100 border border-emerald-300 text-xs font-extrabold text-[#065F46]">
                            Modo Libre (Visible para todos los conectados)
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Tarifa y método de pago */}
                  <div className="text-right shrink-0">
                    <div className="text-xl font-black text-[#059669]">
                      {formatCOP(order.delivery_fee)}
                    </div>
                    <div className="text-xs font-bold text-slate-700">
                      {paymentLabel(order.payment_method)}
                      {approxKm !== null ? ` • ~${approxKm.toFixed(1)} km` : ''}
                    </div>
                  </div>
                </div>

                {/* Recaudo de efectivo destacado */}
                {order.cash_to_collect > 0 && (
                  <div className="rounded-xl bg-amber-100/80 border border-amber-400 px-3 py-2 flex items-center justify-between gap-2 text-xs font-extrabold text-[#78350F]">
                    <span className="inline-flex items-center gap-1.5">
                      <Banknote className="w-4 h-4 text-[#B45309]" />
                      Recaudar efectivo por producto:
                    </span>
                    <span className="text-sm font-black text-[#0F172A]">
                      {formatCOP(order.cash_to_collect)}
                    </span>
                  </div>
                )}

                {/* Direcciones + enlaces rápidos a Google Maps */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-extrabold uppercase tracking-wide text-[#065F46] flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5" />
                        Recogida
                      </span>
                      <a
                        href={buildGoogleMapsNavUrl({
                          lat: order.pickup_lat,
                          lng: order.pickup_lng,
                          address: order.pickup_address,
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#059669] hover:underline"
                      >
                        Maps
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <p className="font-bold text-[#0F172A] text-sm leading-snug">
                      {order.pickup_address}
                    </p>
                  </div>

                  <div className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-extrabold uppercase tracking-wide text-[#92400E] flex items-center gap-1">
                        <Navigation className="w-3.5 h-3.5" />
                        Entrega
                      </span>
                      <a
                        href={buildGoogleMapsNavUrl({
                          lat: order.delivery_lat,
                          lng: order.delivery_lng,
                          address: order.delivery_address,
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#059669] hover:underline"
                      >
                        Maps
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <p className="font-bold text-[#0F172A] text-sm leading-snug">
                      {order.delivery_address}
                    </p>
                  </div>
                </div>

                {/* Cliente, Notas y Repartidor Asignado */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    {(order.client_name || order.client_phone) && (
                      <span className="font-bold text-slate-700">
                        Cliente: {order.client_name || 'Sin nombre'}
                        {order.client_phone ? ` (${order.client_phone})` : ''}
                      </span>
                    )}

                    {order.client_phone && (
                      <div className="inline-flex items-center gap-1.5">
                        <a
                          href={buildWhatsAppUrl(
                            order.client_phone,
                            `Hola ${
                              order.client_name || ''
                            }, te escribimos de Mensajería Nexa sobre tu pedido ${
                              order.order_code
                            }.`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[#065F46] border border-emerald-300 font-extrabold"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          WhatsApp Cliente
                        </a>
                        <a
                          href={`tel:${order.client_phone}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 font-bold"
                        >
                          <Phone className="w-3 h-3" />
                          Llamar
                        </a>
                      </div>
                    )}
                  </div>

                  {assignedDriver && (
                    <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-300">
                      <Bike className="w-4 h-4 text-[#059669]" />
                      <span className="font-extrabold text-[#0F172A]">
                        {assignedDriver.full_name}
                      </span>
                      {assignedDriver.vehicle_plate && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-200 text-[#0F172A] font-mono font-black text-[11px]">
                          {assignedDriver.vehicle_plate}
                        </span>
                      )}
                      {assignedDriver.phone && (
                        <a
                          href={buildWhatsAppUrl(
                            assignedDriver.phone,
                            `Central Mensajería Nexa - Pedido ${order.order_code}`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#059669] font-extrabold hover:underline inline-flex items-center gap-0.5"
                        >
                          WA Moto
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  )}
                </div>

                {order.notes && (
                  <div className="rounded-xl bg-slate-100 border border-slate-300 px-3 py-2 text-xs font-bold text-slate-800">
                    <span className="font-extrabold text-[#0F172A]">
                      Observaciones:
                    </span>{' '}
                    {order.notes}
                  </div>
                )}

                {/* Acciones Operativas (para pedidos pendientes o en curso) */}
                {(order.status === 'pending' ||
                  order.status === 'accepted' ||
                  order.status === 'picked_up') && (
                  <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    {/* Selector + botón de Asignar / Reasignar manualmente */}
                    <div className="flex flex-1 items-center gap-1.5">
                      <select
                        aria-label={`Seleccionar repartidor para ${order.order_code}`}
                        value={defaultSelectDriver}
                        onChange={(e) =>
                          setSelectedDriversByOrder((prev) => ({
                            ...prev,
                            [order.id]: e.target.value,
                          }))
                        }
                        className="flex-1 min-w-0 px-2.5 py-2 rounded-xl border-2 border-slate-300 bg-white text-xs font-bold text-[#0F172A] focus:border-[#059669] focus:outline-none"
                      >
                        {drivers.map((drv) => (
                          <option key={drv.id} value={drv.id}>
                            {drv.full_name}{' '}
                            {drv.vehicle_plate ? `[${drv.vehicle_plate}]` : ''}{' '}
                            {!drv.is_active
                              ? '• Suspendido'
                              : drv.is_online
                              ? '• Conectado'
                              : '• Offline'}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={isBusy || drivers.length === 0}
                        onClick={() => handleReassign(order)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-extrabold shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        {order.driver_id ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5" />
                            Reasignar
                          </>
                        ) : (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            Asignar
                          </>
                        )}
                      </button>
                    </div>

                    {/* Botones Operativos Admin: Forzar paso (GPS), Liberar y Cancelar */}
                    <div className="flex flex-wrap items-center gap-2 self-end sm:self-auto">
                      {order.status === 'accepted' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleForceStep(order, 'picked_up')}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border-2 border-emerald-400 bg-emerald-50 hover:bg-emerald-100 text-[#065F46] text-xs font-extrabold cursor-pointer disabled:opacity-50 transition-colors"
                          title="Confirmar recogida desde la central si falla el GPS del repartidor"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Forzar Recogido
                        </button>
                      )}

                      {order.status === 'picked_up' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleForceStep(order, 'delivered')}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border-2 border-emerald-500 bg-emerald-100 hover:bg-emerald-200 text-[#065F46] text-xs font-extrabold cursor-pointer disabled:opacity-50 transition-colors"
                          title="Confirmar entrega desde la central si falla el GPS del repartidor"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Forzar Entregado
                        </button>
                      )}

                      {(order.status === 'accepted' ||
                        order.status === 'picked_up' ||
                        order.dispatch_mode === 'nearest') && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRelease(order)}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border-2 border-amber-400 bg-amber-50 hover:bg-amber-100 text-[#92400E] text-xs font-extrabold cursor-pointer disabled:opacity-50 transition-colors"
                          title="Devolver pedido a Buscando repartidor en Modo Libre"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Liberar pedido
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleCancel(order)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border-2 border-red-300 bg-red-50 hover:bg-red-100 text-[#991B1B] text-xs font-extrabold cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
