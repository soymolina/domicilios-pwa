'use client';

import React from 'react';
import {
  Banknote,
  BellRing,
  Check,
  Clock,
  FileText,
  MapPin,
  Power,
  Radar,
  Route,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import type { Order, OrderOffer, PaymentMethod, Profile } from '@/types/database';
import { formatCOP, formatColombiaTime } from '@/lib/format';
import { haversineDistanceKm } from '@/lib/geo';

interface AvailableOrdersViewProps {
  driver: Profile;
  activeOffer: { offer: OrderOffer; order: Order } | null;
  freeOrders: Order[];
  nowMs: number;
  busyOrderId: string | null;
  togglingOnline: boolean;
  onGoOnline: () => Promise<void>;
  onAcceptOrder: (orderId: string) => Promise<void>;
  onRejectOffer: (offerId: string) => Promise<void>;
  onTestSound: () => Promise<void>;
}

const OFFER_TOTAL_SECONDS = 25;

function paymentLabel(method: PaymentMethod): string {
  if (method === 'efectivo') return 'Efectivo';
  if (method === 'transferencia') return 'Transferencia';
  return 'Ya pagado';
}

function computeDistances(driver: Profile, order: Order): {
  toPickupKm: number | null;
  routeKm: number | null;
} {
  const toPickupKm =
    driver.last_lat !== null &&
    driver.last_lng !== null &&
    order.pickup_lat !== null &&
    order.pickup_lng !== null
      ? haversineDistanceKm(
          driver.last_lat,
          driver.last_lng,
          order.pickup_lat,
          order.pickup_lng
        )
      : null;

  const routeKm =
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

  return { toPickupKm, routeKm };
}

function OrderDetailsBody({
  driver,
  order,
}: {
  driver: Profile;
  order: Order;
}) {
  const { toPickupKm, routeKm } = computeDistances(driver, order);

  return (
    <div className="space-y-3">
      {/* Encabezado de tarifa en GRANDE */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-lg bg-slate-900 px-2.5 py-0.5 text-sm font-black text-white">
              {order.order_code}
            </span>
            <span className="inline-flex items-center rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-extrabold uppercase text-slate-800">
              {paymentLabel(order.payment_method)}
            </span>
            <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-600">
              <Clock className="h-3.5 w-3.5" />
              {formatColombiaTime(order.created_at)}
            </span>
          </div>
          <p className="mt-1.5 text-4xl font-black tracking-tight text-emerald-700">
            {formatCOP(order.delivery_fee)}
          </p>
        </div>

        {/* Etiquetas de distancia en km */}
        <div className="flex flex-col items-end gap-1">
          {toPickupKm !== null && (
            <span className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-black text-emerald-900">
              <MapPin className="h-3.5 w-3.5 text-emerald-700" />A {toPickupKm}{' '}
              km de ti
            </span>
          )}
          {routeKm !== null && (
            <span className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-800">
              <Route className="h-3.5 w-3.5 text-slate-600" />
              Trayecto: {routeKm} km
            </span>
          )}
        </div>
      </div>

      {/* Etiqueta destacada de Recaudo en Efectivo */}
      {order.cash_to_collect > 0 && (
        <div className="flex items-center gap-2 rounded-xl border-2 border-amber-500 bg-amber-50 px-3 py-2 text-amber-950">
          <Banknote className="h-5 w-5 shrink-0 text-amber-700" />
          <span className="text-base font-black">
            Recaudar: {formatCOP(order.cash_to_collect)}
          </span>
        </div>
      )}

      {/* Direcciones de Recogida y Entrega */}
      <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white">
            <Store className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-black uppercase tracking-wider text-slate-600">
              Recoger en
            </p>
            <p className="text-base font-extrabold leading-snug text-slate-950">
              {order.pickup_address}
            </p>
          </div>
        </div>

        <div className="border-t border-slate-200 pt-2.5 flex items-start gap-2.5">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-white">
            <MapPin className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-black uppercase tracking-wider text-emerald-800">
              Entregar en
            </p>
            <p className="text-base font-extrabold leading-snug text-slate-950">
              {order.delivery_address}
            </p>
          </div>
        </div>
      </div>

      {/* Observaciones / Notas (ej. devuelta de $50.000) */}
      {order.notes && (
        <div className="flex items-start gap-2 rounded-xl border-2 border-amber-300 bg-amber-50/80 px-3 py-2.5">
          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-amber-800" />
          <p className="text-sm font-bold leading-snug text-slate-900">
            {order.notes}
          </p>
        </div>
      )}
    </div>
  );
}

export function AvailableOrdersView({
  driver,
  activeOffer,
  freeOrders,
  nowMs,
  busyOrderId,
  togglingOnline,
  onGoOnline,
  onAcceptOrder,
  onRejectOffer,
  onTestSound,
}: AvailableOrdersViewProps) {
  if (!driver.is_online) {
    return (
      <section
        aria-label="Estado desconectado"
        className="rounded-3xl border-2 border-slate-300 bg-white p-6 text-center shadow-sm"
      >
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-slate-200 text-slate-800">
          <Power className="h-8 w-8" />
        </div>
        <h2 className="mt-4 text-2xl font-black text-slate-950">
          Estás Desconectado
        </h2>
        <p className="mt-2 text-base font-semibold text-slate-700">
          Activa el interruptor <strong className="text-slate-950">CONECTADO</strong>{' '}
          para entrar al radar GPS, escuchar el timbre de despacho y recibir
          pedidos en tiempo real.
        </p>
        <button
          type="button"
          disabled={togglingOnline}
          onClick={() => void onGoOnline()}
          className="mt-5 flex min-h-[60px] w-full items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 px-5 py-3.5 text-lg font-black text-white shadow-md transition active:scale-[0.98] hover:bg-emerald-700 disabled:opacity-60"
        >
          <Power className="h-6 w-6" />
          <span>
            {togglingOnline ? 'Conectando...' : 'Conectarme para recibir pedidos'}
          </span>
        </button>
      </section>
    );
  }

  // Cálculo en vivo de los 25 segundos de la oferta exclusiva por cercanía
  const offerRemainingMs = activeOffer
    ? Math.max(0, new Date(activeOffer.offer.expires_at).getTime() - nowMs)
    : 0;
  const offerRemainingSeconds = Math.min(
    OFFER_TOTAL_SECONDS,
    Math.ceil(offerRemainingMs / 1000)
  );
  const offerProgressPercent = activeOffer
    ? Math.min(
        100,
        Math.max(0, (offerRemainingMs / (OFFER_TOTAL_SECONDS * 1000)) * 100)
      )
    : 0;

  const countdownBarColor =
    offerRemainingSeconds <= 5
      ? 'bg-red-600'
      : offerRemainingSeconds <= 10
        ? 'bg-amber-500'
        : 'bg-emerald-600';

  return (
    <section aria-label="Bandeja de pedidos disponibles" className="space-y-5 pb-6">
      {/* 1. OFERTA EXCLUSIVA POR CERCANÍA (25s) */}
      {activeOffer && offerRemainingSeconds > 0 && (
        <article
          aria-label="Oferta exclusiva por cercanía"
          className="overflow-hidden rounded-3xl border-4 border-emerald-600 bg-white shadow-xl"
        >
          <div className="bg-emerald-700 px-4 py-3 text-white">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 shrink-0 text-amber-300" />
                <span className="text-sm font-black uppercase tracking-wider">
                  Oferta Exclusiva por Cercanía
                </span>
              </div>
              <span
                className={`inline-flex items-center rounded-xl px-3 py-1 text-base font-black ${
                  offerRemainingSeconds <= 6
                    ? 'bg-red-600 text-white'
                    : 'bg-slate-950 text-amber-300'
                }`}
              >
                {offerRemainingSeconds}s
              </span>
            </div>

            {/* Barra visual de cuenta regresiva de 25 segundos */}
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={OFFER_TOTAL_SECONDS}
              aria-valuenow={offerRemainingSeconds}
              aria-label="Cuenta regresiva de 25 segundos para aceptar oferta exclusiva"
              className="mt-2.5 h-3.5 w-full overflow-hidden rounded-full bg-emerald-950/60 p-0.5"
            >
              <div
                className={`h-full rounded-full transition-all duration-200 ${countdownBarColor}`}
                style={{ width: `${offerProgressPercent}%` }}
              />
            </div>
            <p className="mt-1.5 text-xs font-bold text-emerald-100">
              Eres el repartidor libre más cercano. Responde antes de que pasen
              los 25 segundos.
            </p>
          </div>

          <div className="space-y-4 p-4">
            <OrderDetailsBody driver={driver} order={activeOffer.order} />

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={busyOrderId !== null}
                onClick={() => void onAcceptOrder(activeOffer.order.id)}
                className="flex min-h-[66px] w-full items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 px-5 py-4 text-xl font-black uppercase tracking-wide text-white shadow-lg transition active:scale-[0.98] hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Check className="h-7 w-7 stroke-[3]" />
                <span>
                  {busyOrderId === activeOffer.order.id
                    ? 'Asignando pedido...'
                    : 'ACEPTAR PEDIDO'}
                </span>
              </button>

              <button
                type="button"
                disabled={busyOrderId !== null}
                onClick={() => void onRejectOffer(activeOffer.offer.id)}
                className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-slate-300 bg-slate-100 px-4 py-2.5 text-base font-extrabold text-slate-800 transition active:scale-[0.98] hover:bg-slate-200 disabled:opacity-60"
              >
                <X className="h-5 w-5" />
                <span>Rechazar</span>
              </button>
            </div>
          </div>
        </article>
      )}

      {/* 2. PEDIDOS LIBRES DISPONIBLES */}
      <div className="space-y-3.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-base font-black uppercase tracking-wider text-slate-900">
            Pedidos Libres Disponibles ({freeOrders.length})
          </h2>
          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-800">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-600 animate-pulse" />
            En tiempo real
          </span>
        </div>

        {freeOrders.length === 0 ? (
          <div className="rounded-3xl border-2 border-dashed border-slate-300 bg-white p-6 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
              <Radar className="h-7 w-7" />
            </div>
            <h3 className="mt-3 text-lg font-black text-slate-950">
              {activeOffer
                ? 'No hay otros pedidos libres en este momento'
                : 'Esperando nuevos pedidos...'}
            </h3>
            <p className="mt-1 text-sm font-semibold text-slate-600">
              Tu ubicación GPS está activa. Escucharás una alerta sonora apenas
              la central publique un domicilio.
            </p>
            <button
              type="button"
              onClick={() => void onTestSound()}
              className="mt-4 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border-2 border-slate-300 bg-slate-50 px-4 py-2 text-sm font-extrabold text-slate-900 transition hover:bg-slate-100"
            >
              <BellRing className="h-4 w-4 text-emerald-700" />
              <span>Probar timbre</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {freeOrders.map((order) => (
              <article
                key={order.id}
                className="rounded-3xl border-2 border-slate-300 bg-white p-4 shadow-sm transition hover:border-slate-400"
              >
                <OrderDetailsBody driver={driver} order={order} />

                <button
                  type="button"
                  disabled={busyOrderId !== null}
                  onClick={() => void onAcceptOrder(order.id)}
                  className="mt-4 flex min-h-[64px] w-full items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 px-5 py-3.5 text-xl font-black uppercase tracking-wide text-white shadow-md transition active:scale-[0.98] hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Check className="h-6 w-6 stroke-[3]" />
                  <span>
                    {busyOrderId === order.id
                      ? 'Asignando pedido...'
                      : 'ACEPTAR PEDIDO'}
                  </span>
                </button>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
