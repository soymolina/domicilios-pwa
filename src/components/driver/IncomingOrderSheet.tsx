'use client';

import React from 'react';
import {
  Banknote,
  CheckCircle2,
  Clock,
  FileText,
  MapPin,
  Store,
  Zap,
} from 'lucide-react';
import type { Order, PaymentMethod } from '@/types/database';
import { formatCOP } from '@/lib/format';
import { haversineDistanceKm } from '@/lib/geo';
import {
  formatRouteDistance,
  formatRouteEta,
  type StreetRouteSummary,
} from '@/lib/streetRouting';

interface IncomingOrderSheetProps {
  mode: 'auto_assigned' | 'manual_offer';
  order: Order;
  driverLat: number | null;
  driverLng: number | null;
  routeSummary?: StreetRouteSummary | null;
  isNearestOffer?: boolean;
  remainingSeconds?: number;
  totalSeconds?: number;
  busy?: boolean;
  busyAction?: 'accept' | 'reject' | null;
  onAccept?: () => void;
  onReject?: () => void;
  onStart?: () => void;
}

function getPaymentBadge(method: PaymentMethod): {
  label: string;
  classes: string;
} {
  switch (method) {
    case 'efectivo':
      return {
        label: 'Efectivo',
        classes: 'bg-amber-100 text-amber-950 border-amber-300',
      };
    case 'transferencia':
      return {
        label: 'Transferencia',
        classes: 'bg-sky-100 text-sky-950 border-sky-300',
      };
    case 'pagado':
      return {
        label: 'Ya Pagado',
        classes: 'bg-emerald-100 text-emerald-950 border-emerald-300',
      };
  }
}

export function IncomingOrderSheet({
  mode,
  order,
  driverLat,
  driverLng,
  routeSummary = null,
  isNearestOffer = false,
  remainingSeconds = 30,
  totalSeconds = 30,
  busy = false,
  busyAction = null,
  onAccept,
  onReject,
  onStart,
}: IncomingOrderSheetProps) {
  const paymentBadge = getPaymentBadge(order.payment_method);
  const safeTotal = Math.max(1, totalSeconds);
  const safeRemaining = Math.max(0, Math.min(safeTotal, remainingSeconds));
  const progressPct = Math.round((safeRemaining / safeTotal) * 100);

  let distanceLabel: string | null = null;
  if (
    typeof order.pickup_lat === 'number' &&
    Number.isFinite(order.pickup_lat) &&
    typeof order.pickup_lng === 'number' &&
    Number.isFinite(order.pickup_lng) &&
    typeof order.delivery_lat === 'number' &&
    Number.isFinite(order.delivery_lat) &&
    typeof order.delivery_lng === 'number' &&
    Number.isFinite(order.delivery_lng)
  ) {
    const legDelivery = haversineDistanceKm(
      order.pickup_lat,
      order.pickup_lng,
      order.delivery_lat,
      order.delivery_lng
    );
    const legPickup =
      driverLat !== null &&
      Number.isFinite(driverLat) &&
      driverLng !== null &&
      Number.isFinite(driverLng)
        ? haversineDistanceKm(
            driverLat,
            driverLng,
            order.pickup_lat,
            order.pickup_lng
          )
        : 0;
    const totalKm = Math.round((legPickup + legDelivery) * 10) / 10;
    distanceLabel = `${totalKm.toLocaleString('es-CO', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })} km`;
  }

  const barColor =
    safeRemaining <= 5
      ? 'bg-red-500'
      : safeRemaining <= 10
        ? 'bg-amber-400'
        : 'bg-emerald-500';

  return (
    <section
      aria-label={
        mode === 'auto_assigned'
          ? 'Pedido autoaceptado en tu ruta'
          : 'Nuevo pedido disponible'
      }
      className="w-full overflow-hidden rounded-t-[28px] border-t border-slate-200 bg-white shadow-[0_-12px_36px_rgba(15,23,42,0.22)]"
    >
      {/* Franja superior de estado */}
      {mode === 'auto_assigned' ? (
        <div className="flex items-center justify-between gap-2 bg-emerald-600 px-4 py-2.5 text-white">
          <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider">
            <Zap className="h-4 w-4 shrink-0 text-amber-200" />
            <span>AUTOACEPTADO · {order.order_code}</span>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-black">
            <CheckCircle2 className="h-3.5 w-3.5" />
            En tu ruta
          </span>
        </div>
      ) : (
        <div>
          <div className="flex items-center justify-between gap-2 bg-slate-950 px-4 py-2.5 text-white">
            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-ping" />
              <span>NUEVO PEDIDO · {order.order_code}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-extrabold text-emerald-300">
                {isNearestOffer ? 'Oferta cercana' : 'Pedido libre'}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-xs font-black tabular-nums">
                <Clock className="h-3 w-3" />
                {safeRemaining}s
              </span>
            </div>
          </div>
          {/* Barra animada de conteo regresivo */}
          <div className="h-1.5 w-full bg-slate-200">
            <div
              className={`h-full transition-[width] duration-250 ease-linear ${barColor}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Cuerpo */}
      <div className="space-y-3 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-black uppercase tracking-wider text-slate-600">
            1 entrega en la ruta
          </p>
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-black ${paymentBadge.classes}`}
          >
            {paymentBadge.label}
          </span>
        </div>

        {/* Caja de valor destacado + distancia */}
        <div className="rounded-2xl border-2 border-slate-200 bg-slate-50 px-4 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-4xl font-black tracking-tight text-slate-950">
                {formatCOP(order.delivery_fee)}
              </p>
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                Tarifa del envío
              </p>
            </div>
            {routeSummary ? (
              <span className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-sm font-black text-blue-950 shadow-2xs">
                {formatRouteDistance(routeSummary.distanceMeters)} ·{' '}
                {formatRouteEta(routeSummary.durationSeconds)}
              </span>
            ) : (
              distanceLabel && (
                <span className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-black text-slate-900 shadow-2xs">
                  {distanceLabel}
                </span>
              )
            )}
          </div>

          {order.cash_to_collect > 0 && (
            <div className="mt-2 flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-100/80 px-2.5 py-1.5 text-xs font-black text-amber-950">
              <Banknote className="h-4 w-4 shrink-0 text-amber-700" />
              <span>Cobrar producto: {formatCOP(order.cash_to_collect)}</span>
            </div>
          )}
        </div>

        {/* Ruta Recogida -> Entrega */}
        <div className="space-y-2 pl-1">
          <div className="flex items-start gap-2.5">
            <div className="flex flex-col items-center">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-950 text-white">
                <Store className="h-3.5 w-3.5" />
              </span>
              <span className="my-0.5 h-5 w-0.5 bg-slate-300" />
            </div>
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="truncate text-sm font-black text-slate-950">
                {order.pickup_address}
              </p>
              {order.client_name && (
                <p className="truncate text-xs font-bold text-slate-500">
                  Cliente: {order.client_name}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-start gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
              <MapPin className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="line-clamp-2 text-sm font-bold leading-snug text-slate-800">
                {order.delivery_address}
              </p>
            </div>
          </div>
        </div>

        {/* Notas */}
        {order.notes && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950">
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <p className="line-clamp-2 leading-snug">{order.notes}</p>
          </div>
        )}

        {/* Botones de acción */}
        {mode === 'auto_assigned' ? (
          <button
            type="button"
            onClick={onStart}
            className="flex min-h-[56px] w-full touch-manipulation items-center justify-center rounded-full bg-slate-950 px-6 text-base font-black text-white shadow-md transition hover:bg-slate-800 active:scale-[0.99] cursor-pointer"
          >
            Comenzar
          </button>
        ) : (
          <div className="grid grid-cols-[1fr_1.65fr] gap-2.5 pt-0.5">
            <button
              type="button"
              disabled={busy}
              onClick={onReject}
              className="flex min-h-[56px] touch-manipulation items-center justify-center rounded-full border-2 border-slate-300 bg-white px-4 text-sm font-black text-slate-800 transition hover:border-red-400 hover:bg-red-50 hover:text-red-700 active:scale-[0.98] disabled:opacity-60 cursor-pointer"
            >
              {busy && busyAction === 'reject' ? 'Rechazando...' : 'Rechazar'}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={onAccept}
              className="relative flex min-h-[56px] touch-manipulation items-center justify-center overflow-hidden rounded-full bg-emerald-700 px-4 text-base font-black text-white shadow-md transition active:scale-[0.98] disabled:opacity-70 cursor-pointer"
            >
              {/* Progreso vivo dentro del botón */}
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 bg-emerald-500 transition-[width] duration-250 ease-linear"
                style={{ width: `${progressPct}%` }}
              />
              <span className="relative z-10 tabular-nums">
                {busy && busyAction !== 'reject'
                  ? 'Aceptando...'
                  : `Aceptar · ${safeRemaining}s`}
              </span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
