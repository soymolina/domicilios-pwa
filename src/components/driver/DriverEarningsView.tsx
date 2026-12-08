'use client';

import React from 'react';
import {
  Banknote,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  MapPin,
  PackageCheck,
  Store,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { Order, Profile } from '@/types/database';
import { computeDailyFinances } from '@/lib/dataService';
import {
  formatCOP,
  formatColombiaTime,
  getTodayColombiaDateKey,
  toColombiaDateKey,
} from '@/lib/format';

interface DriverEarningsViewProps {
  driver: Profile;
  orders: Order[];
}

export function DriverEarningsView({
  driver,
  orders,
}: DriverEarningsViewProps) {
  const todayKey = getTodayColombiaDateKey();
  const summaries = computeDailyFinances(todayKey, [driver], orders);
  const summary = summaries[0] ?? {
    driver,
    delivered_count: 0,
    total_delivery_fees: 0,
    central_commission: 0,
    driver_net_earnings: 0,
    total_cash_collected: 0,
  };

  const commissionPercent = Math.round(
    (Number.isFinite(driver.commission_rate) ? driver.commission_rate : 0.2) *
      100
  );

  const deliveredToday = orders
    .filter(
      (order) =>
        order.status === 'delivered' &&
        order.driver_id === driver.id &&
        toColombiaDateKey(order.delivered_at || order.created_at) === todayKey
    )
    .sort(
      (a, b) =>
        new Date(b.delivered_at || b.created_at).getTime() -
        new Date(a.delivered_at || a.created_at).getTime()
    );

  return (
    <section
      aria-label="Mis Ganancias de Hoy"
      className="space-y-4 pb-6"
    >
      {/* Tarjeta Principal: Tu Ganancia Neta de Hoy en GRANDE */}
      <div className="rounded-3xl border-2 border-emerald-700 bg-emerald-700 p-5 text-white shadow-lg">
        <div className="flex items-center justify-between gap-2 text-xs font-black uppercase tracking-wider text-emerald-100">
          <span className="inline-flex items-center gap-1.5">
            <Wallet className="h-4 w-4" />
            Tu Ganancia Neta de Hoy
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-900/70 px-2.5 py-1 text-emerald-100">
            <CalendarDays className="h-3.5 w-3.5" />
            {todayKey}
          </span>
        </div>

        <p className="mt-2 text-5xl font-black tracking-tight text-white">
          {formatCOP(summary.driver_net_earnings)}
        </p>

        <p className="mt-2 text-sm font-bold text-emerald-100">
          Libre para ti después de descontar el {commissionPercent}% de comisión
          de la central.
        </p>
      </div>

      {/* Cuadrícula de métricas del día */}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border-2 border-slate-300 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-slate-600">
            <PackageCheck className="h-4 w-4 text-emerald-700" />
            <span>Entregados hoy</span>
          </div>
          <p className="mt-1.5 text-3xl font-black text-slate-950">
            {summary.delivered_count}
          </p>
          <p className="mt-0.5 text-xs font-bold text-slate-600">
            {summary.delivered_count === 1
              ? '1 domicilio finalizado'
              : `${summary.delivered_count} domicilios finalizados`}
          </p>
        </div>

        <div className="rounded-2xl border-2 border-slate-300 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-slate-600">
            <TrendingUp className="h-4 w-4 text-emerald-700" />
            <span>Total Bruto</span>
          </div>
          <p className="mt-1.5 text-2xl font-black text-slate-950">
            {formatCOP(summary.total_delivery_fees)}
          </p>
          <p className="mt-0.5 text-xs font-bold text-slate-600">
            Suma de domicilios
          </p>
        </div>

        <div className="rounded-2xl border-2 border-slate-300 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-slate-600">
            <Building2 className="h-4 w-4 text-slate-700" />
            <span>Comisión Central</span>
          </div>
          <p className="mt-1.5 text-2xl font-black text-red-700">
            {formatCOP(summary.central_commission)}
          </p>
          <p className="mt-0.5 text-xs font-bold text-slate-600">
            Tarifa del {commissionPercent}% a entregar
          </p>
        </div>

        <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 shadow-xs">
          <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-amber-900">
            <Banknote className="h-4 w-4 text-amber-700" />
            <span>Recaudo Productos</span>
          </div>
          <p className="mt-1.5 text-2xl font-black text-amber-950">
            {formatCOP(summary.total_cash_collected)}
          </p>
          <p className="mt-0.5 text-xs font-bold text-amber-900">
            Efectivo cobrado hoy
          </p>
        </div>
      </div>

      {/* Lista resumida de entregas realizadas hoy */}
      <div className="rounded-3xl border-2 border-slate-300 bg-white p-4 shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <h3 className="text-base font-black uppercase tracking-wider text-slate-950">
            Mis Entregas de Hoy ({deliveredToday.length})
          </h3>
          <span className="text-xs font-bold text-slate-600">
            Hora Colombia (UTC-5)
          </span>
        </div>

        {deliveredToday.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-base font-extrabold text-slate-700">
              Aún no registras entregas finalizadas hoy.
            </p>
            <p className="mt-1 text-sm font-semibold text-slate-500">
              Cada pedido que marques como entregado aparecerá aquí al instante.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-200">
            {deliveredToday.map((order) => {
              const rate = Number.isFinite(driver.commission_rate)
                ? driver.commission_rate
                : 0.2;
              const orderCommission = Math.round(order.delivery_fee * rate);
              const orderNet = order.delivery_fee - orderCommission;

              return (
                <li key={order.id} className="py-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-0.5 text-sm font-black text-white">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        {order.order_code}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-extrabold text-slate-600">
                        <Clock className="h-3.5 w-3.5" />
                        {formatColombiaTime(
                          order.delivered_at || order.created_at
                        )}
                      </span>
                    </div>

                    <div className="text-right">
                      <p className="text-lg font-black text-emerald-700">
                        +{formatCOP(orderNet)}{' '}
                        <span className="text-xs font-bold text-slate-500">
                          neto
                        </span>
                      </p>
                      <p className="text-xs font-bold text-slate-600">
                        Domicilio: {formatCOP(order.delivery_fee)}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1 text-xs font-bold text-slate-700">
                    <p className="flex items-center gap-1.5 truncate">
                      <Store className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      <span className="truncate">{order.pickup_address}</span>
                    </p>
                    <p className="flex items-center gap-1.5 truncate">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                      <span className="truncate">{order.delivery_address}</span>
                    </p>
                  </div>

                  {order.cash_to_collect > 0 && (
                    <div className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-black text-amber-950">
                      <Banknote className="h-3.5 w-3.5 text-amber-700" />
                      <span>
                        Recaudado producto: {formatCOP(order.cash_to_collect)}
                      </span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
