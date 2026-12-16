'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  Clock,
  CreditCard,
  ExternalLink,
  FileText,
  LocateFixed,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  RefreshCw,
  ShieldCheck,
  Store,
  User,
} from 'lucide-react';
import type { Order, PaymentMethod } from '@/types/database';
import {
  buildDefaultMapsNavUrl,
  buildWhatsAppUrl,
  formatCOP,
  formatColombiaTime,
} from '@/lib/format';
import { haversineDistanceKm } from '@/lib/geo';
import { isDemoMode } from '@/lib/dataService';
import {
  evaluateDriverStepGate,
  formatDistanceMeters,
  GEOFENCE_RADIUS_METERS,
} from '@/lib/orderIntegrity';
import { SlideToConfirm } from '@/components/driver/SlideToConfirm';

interface ActiveOrderViewProps {
  order: Order;
  actionLoading: boolean;
  driverLat: number | null;
  driverLng: number | null;
  gpsMode: 'checking' | 'real' | 'simulated';
  gpsAccuracy: number | null;
  onRefreshGps: () => Promise<void>;
  onMarkPickedUp: (orderId: string) => Promise<void>;
  onMarkDelivered: (orderId: string) => Promise<void>;
}

function getPaymentMethodBadge(method: PaymentMethod): {
  label: string;
  classes: string;
} {
  switch (method) {
    case 'efectivo':
      return {
        label: 'Pago en Efectivo',
        classes: 'bg-amber-100 text-amber-950 border-amber-400',
      };
    case 'transferencia':
      return {
        label: 'Transferencia',
        classes: 'bg-sky-100 text-sky-950 border-sky-400',
      };
    case 'pagado':
      return {
        label: 'Ya Pagado',
        classes: 'bg-emerald-100 text-emerald-950 border-emerald-400',
      };
  }
}

export function ActiveOrderView({
  order,
  actionLoading,
  driverLat,
  driverLng,
  gpsMode,
  gpsAccuracy,
  onRefreshGps,
  onMarkPickedUp,
  onMarkDelivered,
}: ActiveOrderViewProps) {
  const isStepPickup = order.status === 'accepted';
  const paymentBadge = getPaymentMethodBadge(order.payment_method);
  const [clockMs, setClockMs] = useState<number>(() => Date.now());
  const [refreshingGps, setRefreshingGps] = useState<boolean>(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const gate = evaluateDriverStepGate(
    order,
    isStepPickup ? 'picked_up' : 'delivered',
    {
      driverLat,
      driverLng,
      gpsSimulated: gpsMode === 'simulated',
      gpsChecking: gpsMode === 'checking',
      nowMs: clockMs,
      allowSimulatedGps: isDemoMode(),
    }
  );

  const handleGpsRefreshClick = async () => {
    if (refreshingGps) return;
    setRefreshingGps(true);
    try {
      await onRefreshGps();
    } finally {
      setRefreshingGps(false);
    }
  };

  const renderGeofenceBanner = () => {
    if (gate.allowed) {
      return (
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-extrabold text-emerald-950 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" />
            <span className="leading-snug">
              {gate.targetHasCoords && gate.distanceMeters !== null
                ? `En zona de ${isStepPickup ? 'recogida' : 'entrega'} (${formatDistanceMeters(gate.distanceMeters)}${gpsAccuracy !== null ? ` · GPS ±${Math.round(gpsAccuracy)}m` : ''}) · Desliza para confirmar`
                : `Dirección sin pin exacto · Desliza para confirmar ${isStepPickup ? 'recogida' : 'entrega'}`}
            </span>
          </div>
        </div>
      );
    }

    if (gate.blockReason === 'too_fast') {
      return (
        <div className="rounded-2xl border border-sky-300 bg-sky-50 px-3.5 py-2.5 text-xs font-extrabold text-sky-950 flex items-center gap-2">
          <Clock className="h-4 w-4 shrink-0 text-sky-700" />
          <span className="leading-snug">
            {gate.distanceMeters !== null
              ? `En zona (${formatDistanceMeters(gate.distanceMeters)}) · Disponible en ${gate.remainingSeconds}s`
              : `Tiempo mínimo de seguridad · Disponible en ${gate.remainingSeconds}s`}
          </span>
        </div>
      );
    }

    const isOut = gate.blockReason === 'out_of_geofence';
    return (
      <div
        role="status"
        className={`rounded-2xl border-2 px-3.5 py-3 text-xs font-bold space-y-2 ${
          isOut
            ? 'border-amber-400 bg-amber-50 text-amber-950'
            : 'border-red-300 bg-red-50 text-red-950'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            {isOut ? (
              <LocateFixed className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            )}
            <div className="min-w-0 space-y-0.5">
              <p className="font-black leading-snug">
                {isOut && gate.distanceMeters !== null
                  ? `Estás a ${formatDistanceMeters(gate.distanceMeters)} del punto · Acércate a menos de ${GEOFENCE_RADIUS_METERS} m`
                  : gate.message}
              </p>
              <p className="text-[11px] font-semibold opacity-85 leading-snug">
                Si ya estás en el sitio y tu GPS falla, avisa a la central.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={refreshingGps}
            onClick={() => void handleGpsRefreshClick()}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-900 bg-white px-2.5 py-1.5 text-[11px] font-black text-slate-900 shadow-2xs hover:bg-slate-100 active:scale-95 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshingGps ? 'animate-spin' : ''}`}
            />
            <span>Actualizar GPS</span>
          </button>
        </div>
      </div>
    );
  };

  const pickupNav = buildDefaultMapsNavUrl({
    lat: order.pickup_lat,
    lng: order.pickup_lng,
    address: order.pickup_address,
  });

  const deliveryNav = buildDefaultMapsNavUrl({
    lat: order.delivery_lat,
    lng: order.delivery_lng,
    address: order.delivery_address,
  });

  const cleanTel = order.client_phone
    ? order.client_phone.replace(/[^\d+]/g, '')
    : '';

  const whatsappUrl = order.client_phone
    ? buildWhatsAppUrl(
        order.client_phone,
        isStepPickup
          ? `Hola${order.client_name ? ` ${order.client_name}` : ''}, soy tu repartidor del pedido ${order.order_code}. Voy en camino a recoger tu pedido.`
          : `Hola${order.client_name ? ` ${order.client_name}` : ''}, soy tu repartidor del pedido ${order.order_code}. Ya recogí tu pedido y voy en camino a entregarlo.`
      )
    : '';

  const routeDistanceKm =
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

  return (
    <section
      aria-label="Pedido activo en curso"
      className="space-y-4 pb-6"
    >
      {/* Indicador de progreso Paso 1 -> Paso 2 */}
      <div className="rounded-2xl border-2 border-slate-900 bg-slate-900 p-3.5 text-white shadow-md">
        <div className="flex items-center justify-between text-xs font-extrabold uppercase tracking-wider text-emerald-300">
          <span>Servicio en curso</span>
          <span>
            Aceptado {formatColombiaTime(order.accepted_at || order.created_at)}
          </span>
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <div
            className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-extrabold transition-colors ${
              isStepPickup
                ? 'bg-emerald-500 text-slate-950 shadow-sm'
                : 'bg-slate-800 text-emerald-300'
            }`}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-950 text-xs font-black text-white">
              {isStepPickup ? '1' : '✓'}
            </span>
            <span>1. Ir a Recoger</span>
          </div>

          <div
            className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-extrabold transition-colors ${
              !isStepPickup
                ? 'bg-emerald-500 text-slate-950 shadow-sm'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-950 text-xs font-black text-white">
              2
            </span>
            <span>2. Ir a Entregar</span>
          </div>
        </div>
      </div>

      {/* Tarjeta principal del Pedido Activo */}
      <div className="overflow-hidden rounded-3xl border-2 border-slate-300 bg-white shadow-md">
        {/* Encabezado: Código #XXXX + Valor en GRANDE + Método de Pago */}
        <div className="border-b-2 border-slate-200 bg-slate-50 px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center rounded-xl bg-slate-900 px-3 py-1 text-lg font-black tracking-tight text-white">
              Pedido {order.order_code}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-xl border-2 px-3 py-1 text-xs font-extrabold uppercase tracking-wide ${paymentBadge.classes}`}
            >
              <CreditCard className="h-4 w-4" />
              {paymentBadge.label}
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                Valor del domicilio
              </p>
              <p className="text-4xl font-black tracking-tight text-emerald-700">
                {formatCOP(order.delivery_fee)}
              </p>
            </div>
            {routeDistanceKm !== null && (
              <span className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700">
                Trayecto: {routeDistanceKm} km
              </span>
            )}
          </div>

          {order.client_name && (
            <div className="mt-2.5 flex items-center gap-2 text-sm font-bold text-slate-800">
              <User className="h-4 w-4 shrink-0 text-slate-600" />
              <span>Cliente: {order.client_name}</span>
            </div>
          )}
        </div>

        <div className="space-y-4 p-4">
          {/* Alerta destacada si debe recaudar efectivo */}
          {order.cash_to_collect > 0 && (
            <div
              role="alert"
              className="rounded-2xl border-2 border-amber-500 bg-amber-50 p-3.5 text-amber-950"
            >
              <div className="flex items-start gap-2.5">
                <Banknote className="mt-0.5 h-6 w-6 shrink-0 text-amber-700" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-black uppercase tracking-wider text-amber-800">
                    Atención — Recaudar efectivo de producto
                  </p>
                  <p className="mt-0.5 text-2xl font-black text-amber-950">
                    {formatCOP(order.cash_to_collect)}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Notas / Observaciones (ej. Llevar devuelta de $50.000) */}
          {order.notes && (
            <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/70 p-3.5">
              <div className="flex items-start gap-2.5">
                <FileText className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-amber-900">
                    Observaciones / Instrucciones
                  </p>
                  <p className="mt-1 text-base font-bold leading-snug text-slate-900">
                    {order.notes}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* PASO 1: IR A RECOGER */}
          {isStepPickup ? (
            <div className="space-y-4">
              <div className="rounded-2xl border-2 border-emerald-600 bg-emerald-50/70 p-4">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-emerald-900">
                  <Store className="h-4 w-4 shrink-0 text-emerald-700" />
                  <span>Paso 1 — Dirección de Recogida</span>
                </div>
                <p className="mt-1.5 text-xl font-black leading-snug text-slate-950">
                  {order.pickup_address}
                </p>

                <a
                  href={pickupNav.href}
                  target={pickupNav.isNativeScheme ? undefined : '_blank'}
                  rel={pickupNav.isNativeScheme ? undefined : 'noopener noreferrer'}
                  className="mt-3.5 flex min-h-[58px] w-full items-center justify-center gap-2.5 rounded-2xl border-2 border-slate-900 bg-slate-900 px-4 py-3.5 text-center text-base font-extrabold text-white shadow-sm transition active:scale-[0.98] hover:bg-slate-800"
                >
                  <Navigation className="h-5 w-5 shrink-0 text-emerald-400" />
                  <span>Navegar a Recogida</span>
                  <ExternalLink className="h-4 w-4 shrink-0 opacity-80" />
                </a>
              </div>

              {/* Vista previa de hacia dónde va después */}
              <div className="rounded-2xl border border-slate-300 bg-slate-50 px-3.5 py-3">
                <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Siguiente destino (Entrega)
                </p>
                <p className="mt-0.5 text-sm font-bold text-slate-800">
                  {order.delivery_address}
                </p>
              </div>

              {/* Contacto rápido con el cliente */}
              {order.client_phone && (
                <div className="grid grid-cols-2 gap-2.5">
                  <a
                    href={`tel:${cleanTel}`}
                    className="flex min-h-[54px] items-center justify-center gap-2 rounded-2xl border-2 border-slate-300 bg-white px-3 py-3 text-base font-extrabold text-slate-900 shadow-xs transition active:scale-[0.98] hover:bg-slate-100"
                  >
                    <Phone className="h-5 w-5 shrink-0 text-slate-800" />
                    <span>Llamar</span>
                  </a>
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-[54px] items-center justify-center gap-2 rounded-2xl border-2 border-emerald-700 bg-emerald-50 px-3 py-3 text-base font-extrabold text-emerald-950 shadow-xs transition active:scale-[0.98] hover:bg-emerald-100"
                  >
                    <MessageCircle className="h-5 w-5 shrink-0 text-emerald-700" />
                    <span>WhatsApp</span>
                  </a>
                </div>
              )}

              {/* Acción Principal Paso 1 */}
              <div className="space-y-2.5">
                {renderGeofenceBanner()}
                <SlideToConfirm
                  key={`${order.id}-picked_up`}
                  variant="pickup"
                  label="Desliza si ya recogiste"
                  loadingLabel="Confirmando recogida..."
                  lockedLabel={gate.lockedLabel}
                  disabled={!gate.allowed || actionLoading}
                  loading={actionLoading}
                  onConfirm={() => onMarkPickedUp(order.id)}
                />
              </div>
            </div>
          ) : (
            /* PASO 2: IR A ENTREGAR */
            <div className="space-y-4">
              <div className="rounded-2xl border-2 border-emerald-600 bg-emerald-50/70 p-4">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-emerald-900">
                  <MapPin className="h-4 w-4 shrink-0 text-emerald-700" />
                  <span>Paso 2 — Dirección de Entrega</span>
                </div>
                <p className="mt-1.5 text-xl font-black leading-snug text-slate-950">
                  {order.delivery_address}
                </p>

                <a
                  href={deliveryNav.href}
                  target={deliveryNav.isNativeScheme ? undefined : '_blank'}
                  rel={deliveryNav.isNativeScheme ? undefined : 'noopener noreferrer'}
                  className="mt-3.5 flex min-h-[58px] w-full items-center justify-center gap-2.5 rounded-2xl border-2 border-slate-900 bg-slate-900 px-4 py-3.5 text-center text-base font-extrabold text-white shadow-sm transition active:scale-[0.98] hover:bg-slate-800"
                >
                  <Navigation className="h-5 w-5 shrink-0 text-emerald-400" />
                  <span>Navegar a Entrega</span>
                  <ExternalLink className="h-4 w-4 shrink-0 opacity-80" />
                </a>
              </div>

              {/* Contacto rápido con el cliente */}
              {order.client_phone && (
                <div className="grid grid-cols-2 gap-2.5">
                  <a
                    href={`tel:${cleanTel}`}
                    className="flex min-h-[54px] items-center justify-center gap-2 rounded-2xl border-2 border-slate-300 bg-white px-3 py-3 text-base font-extrabold text-slate-900 shadow-xs transition active:scale-[0.98] hover:bg-slate-100"
                  >
                    <Phone className="h-5 w-5 shrink-0 text-slate-800" />
                    <span>Llamar</span>
                  </a>
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-[54px] items-center justify-center gap-2 rounded-2xl border-2 border-emerald-700 bg-emerald-50 px-3 py-3 text-base font-extrabold text-emerald-950 shadow-xs transition active:scale-[0.98] hover:bg-emerald-100"
                  >
                    <MessageCircle className="h-5 w-5 shrink-0 text-emerald-700" />
                    <span>WhatsApp</span>
                  </a>
                </div>
              )}

              {/* Resumen grande de cuánto cobrar al entregar */}
              <div className="rounded-2xl border-2 border-slate-900 bg-slate-100 p-4">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-700">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                  <span>Resumen de cobro al entregar</span>
                </div>

                {order.payment_method === 'efectivo' ||
                order.cash_to_collect > 0 ? (
                  <div className="mt-2 space-y-1.5">
                    {order.cash_to_collect > 0 && (
                      <div className="flex items-center justify-between text-base font-bold text-slate-900">
                        <span>Efectivo producto a recaudar:</span>
                        <span className="font-black text-amber-800">
                          {formatCOP(order.cash_to_collect)}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-base font-bold text-slate-900">
                      <span>
                        Domicilio ({paymentBadge.label.toLowerCase()}):
                      </span>
                      <span className="font-black text-emerald-800">
                        {formatCOP(order.delivery_fee)}
                      </span>
                    </div>
                    <div className="mt-2 border-t-2 border-slate-300 pt-2 flex items-baseline justify-between">
                      <span className="text-sm font-black uppercase text-slate-800">
                        Total efectivo a recibir:
                      </span>
                      <span className="text-3xl font-black text-slate-950">
                        {formatCOP(
                          order.cash_to_collect +
                            (order.payment_method === 'efectivo'
                              ? order.delivery_fee
                              : 0)
                        )}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 text-lg font-black text-emerald-800">
                    No cobrar efectivo ({paymentBadge.label}). Solo entregar al
                    cliente.
                  </p>
                )}
              </div>

              {/* Acción Final Paso 2 */}
              <div className="space-y-2.5">
                {renderGeofenceBanner()}
                <SlideToConfirm
                  key={`${order.id}-delivered`}
                  variant="delivery"
                  label="Desliza para entregar"
                  loadingLabel="Finalizando entrega..."
                  lockedLabel={gate.lockedLabel}
                  disabled={!gate.allowed || actionLoading}
                  loading={actionLoading}
                  onConfirm={() => onMarkDelivered(order.id)}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
