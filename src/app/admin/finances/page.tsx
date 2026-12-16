'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Banknote,
  Bike,
  Building2,
  Calculator,
  Calendar,
  CheckCircle2,
  Download,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { Order, OrderIntegrityMap, Profile } from '@/types/database';
import {
  computeDailyFinances,
  getDrivers,
  getOrderIntegrityMap,
  getOrders,
  subscribeRealtime,
} from '@/lib/dataService';
import {
  formatColombiaTime,
  formatCOP,
  getTodayColombiaDateKey,
  toColombiaDateKey,
} from '@/lib/format';
import {
  analyzeOrderSuspicion,
  formatDistanceMeters,
  formatDurationShort,
} from '@/lib/orderIntegrity';

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (str.includes('"') || str.includes(',') || str.includes(';') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export default function AdminFinancesPage() {
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    getTodayColombiaDateKey()
  );
  const [drivers, setDrivers] = useState<Profile[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderIntegrityMap, setOrderIntegrityMap] =
    useState<OrderIntegrityMap>({});
  const [exportedBanner, setExportedBanner] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const [driversList, ordersList, integrityMap] = await Promise.all([
      getDrivers(),
      getOrders(),
      getOrderIntegrityMap(),
    ]);
    setDrivers(driversList);
    setOrders(ordersList);
    setOrderIntegrityMap(integrityMap);
  }, []);

  useEffect(() => {
    let active = true;

    Promise.all([getDrivers(), getOrders(), getOrderIntegrityMap()]).then(
      ([driversList, ordersList, integrityMap]) => {
        if (!active) return;
        setDrivers(driversList);
        setOrders(ordersList);
        setOrderIntegrityMap(integrityMap);
      }
    );

    const unsubscribe = subscribeRealtime(() => {
      if (!active) return;
      void loadData();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [loadData]);

  const summaries = useMemo(
    () => computeDailyFinances(selectedDate, drivers, orders),
    [selectedDate, drivers, orders]
  );

  const totals = useMemo(() => {
    return summaries.reduce(
      (acc, row) => {
        acc.deliveredCount += row.delivered_count;
        acc.totalFees += row.total_delivery_fees;
        acc.centralCommission += row.central_commission;
        acc.driverNet += row.driver_net_earnings;
        acc.cashCollected += row.total_cash_collected;
        return acc;
      },
      {
        deliveredCount: 0,
        totalFees: 0,
        centralCommission: 0,
        driverNet: 0,
        cashCollected: 0,
      }
    );
  }, [summaries]);

  const deliveredOrdersOnDate = useMemo(() => {
    return orders.filter(
      (ord) =>
        ord.status === 'delivered' &&
        toColombiaDateKey(ord.delivered_at || ord.created_at) === selectedDate
    );
  }, [orders, selectedDate]);

  const driversById = useMemo(
    () => new Map(drivers.map((d) => [d.id, d])),
    [drivers]
  );

  const handleExportCSV = () => {
    const headers = [
      'Fecha',
      'Repartidor',
      'Placa',
      'Telefono',
      'Porcentaje Comision Central',
      'Domicilios Entregados',
      'Total Domicilios (COP)',
      'Comision Central (COP)',
      'Ganancia Neta Repartidor (COP)',
      'Efectivo Productos Recaudado (COP)',
    ];

    const rows = summaries.map((item) => {
      const pct = `${Math.round(item.driver.commission_rate * 100)}%`;
      return [
        selectedDate,
        item.driver.full_name,
        item.driver.vehicle_plate || 'Sin placa',
        item.driver.phone || 'Sin teléfono',
        pct,
        item.delivered_count,
        formatCOP(item.total_delivery_fees),
        formatCOP(item.central_commission),
        formatCOP(item.driver_net_earnings),
        formatCOP(item.total_cash_collected),
      ];
    });

    const totalsRow = [
      selectedDate,
      'TOTAL GLOBAL DEL DIA',
      '—',
      '—',
      '—',
      totals.deliveredCount,
      formatCOP(totals.totalFees),
      formatCOP(totals.centralCommission),
      formatCOP(totals.driverNet),
      formatCOP(totals.cashCollected),
    ];

    const allLines = [headers, ...rows, totalsRow]
      .map((line) => line.map((cell) => escapeCsvCell(cell)).join(','))
      .join('\r\n');

    // BOM UTF-8 (\uFEFF) para compatibilidad directa con Microsoft Excel en español
    const csvContent = `\uFEFF${allLines}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = `cuadre-caja-domicentral-${selectedDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setExportedBanner(
      `Archivo cuadre-caja-domicentral-${selectedDate}.csv descargado correctamente.`
    );
    window.setTimeout(() => setExportedBanner(null), 4000);
  };

  const todayKey = getTodayColombiaDateKey();

  return (
    <div className="space-y-6">
      {/* Encabezado de Cuadre de Caja con selector de fecha y botón Exportar CSV */}
      <section className="bg-white border-2 border-slate-300 rounded-2xl p-4 sm:p-6 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/admin"
              className="inline-flex items-center gap-1 text-xs font-extrabold text-[#059669] hover:underline"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Volver a Central en Vivo
            </Link>
            <span className="text-slate-300">•</span>
            <span className="text-xs font-bold text-slate-600">
              Zona horaria Colombia (UTC-5)
            </span>
          </div>

          <h1 className="text-xl sm:text-2xl font-black text-[#0F172A] flex items-center gap-2.5">
            <Calculator className="w-6 h-6 text-[#059669] shrink-0" />
            Cuadre de Caja Diario y Liquidación
          </h1>
          <p className="text-xs sm:text-sm font-semibold text-slate-600">
            Liquidación automática de tarifas de domicilio, comisión de la central y efectivo recaudado por repartidor.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 bg-slate-50 border-2 border-slate-300 rounded-xl px-3 py-2">
            <Calendar className="w-4 h-4 text-[#059669] shrink-0" />
            <label
              htmlFor="finances-date-filter"
              className="text-xs font-extrabold text-slate-700"
            >
              Fecha:
            </label>
            <input
              id="finances-date-filter"
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="text-sm font-extrabold text-[#0F172A] bg-transparent focus:outline-none"
            />
          </div>

          {selectedDate !== todayKey && (
            <button
              type="button"
              onClick={() => setSelectedDate(todayKey)}
              className="px-3 py-2.5 rounded-xl border-2 border-slate-300 bg-white hover:bg-slate-100 text-xs font-extrabold text-slate-800 cursor-pointer"
            >
              Hoy
            </button>
          )}

          <button
            type="button"
            onClick={handleExportCSV}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#059669] hover:bg-[#047857] text-white text-xs sm:text-sm font-black shadow-xs cursor-pointer transition-colors"
          >
            <Download className="w-4 h-4" />
            Exportar CSV
          </button>
        </div>
      </section>

      {exportedBanner && (
        <div
          role="status"
          className="rounded-2xl bg-emerald-50 border-2 border-[#059669] p-3.5 text-xs sm:text-sm font-extrabold text-[#065F46] flex items-center gap-2"
        >
          <CheckCircle2 className="w-5 h-5 text-[#059669] shrink-0" />
          <span>{exportedBanner}</span>
        </div>
      )}

      {/* Tarjetas de Totales Globales del Día */}
      <section
        aria-label="Totales globales del día"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
      >
        <div className="rounded-2xl bg-white border-2 border-slate-200 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-extrabold uppercase text-slate-600">
            <span>Entregados</span>
            <Bike className="w-4 h-4 text-slate-700" />
          </div>
          <div className="text-2xl sm:text-3xl font-black text-[#0F172A]">
            {totals.deliveredCount}
          </div>
          <p className="text-[11px] font-semibold text-slate-600">
            Domicilios finalizados
          </p>
        </div>

        <div className="rounded-2xl bg-white border-2 border-slate-200 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-extrabold uppercase text-slate-600">
            <span>Total Domicilios</span>
            <TrendingUp className="w-4 h-4 text-[#059669]" />
          </div>
          <div className="text-2xl font-black text-[#0F172A]">
            {formatCOP(totals.totalFees)}
          </div>
          <p className="text-[11px] font-semibold text-slate-600">
            Bruto generado en tarifas
          </p>
        </div>

        <div className="rounded-2xl bg-emerald-50 border-2 border-[#059669] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-extrabold uppercase text-[#065F46]">
            <span>Comisión Central</span>
            <Building2 className="w-4 h-4 text-[#059669]" />
          </div>
          <div className="text-2xl font-black text-[#059669]">
            {formatCOP(totals.centralCommission)}
          </div>
          <p className="text-[11px] font-bold text-[#065F46]">
            Ingreso neto para la central
          </p>
        </div>

        <div className="rounded-2xl bg-white border-2 border-slate-200 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-extrabold uppercase text-slate-600">
            <span>Neto Repartidores</span>
            <Wallet className="w-4 h-4 text-blue-700" />
          </div>
          <div className="text-2xl font-black text-[#0F172A]">
            {formatCOP(totals.driverNet)}
          </div>
          <p className="text-[11px] font-semibold text-slate-600">
            Ganancia libre de domiciliarios
          </p>
        </div>

        <div className="rounded-2xl bg-amber-50 border-2 border-amber-400 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-extrabold uppercase text-[#92400E]">
            <span>Recaudo Productos</span>
            <Banknote className="w-4 h-4 text-[#D97706]" />
          </div>
          <div className="text-2xl font-black text-[#78350F]">
            {formatCOP(totals.cashCollected)}
          </div>
          <p className="text-[11px] font-bold text-[#92400E]">
            Efectivo cobrado a clientes
          </p>
        </div>
      </section>

      {/* Tabla Detallada por Repartidor (Escritorio + Móvil Adaptable) */}
      <section className="bg-white border-2 border-slate-300 rounded-2xl shadow-xs overflow-hidden">
        <div className="p-4 sm:p-5 border-b-2 border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-[#0F172A]">
              Liquidación Detallada por Repartidor ({selectedDate})
            </h2>
            <p className="text-xs font-semibold text-slate-600">
              Cada repartidor liquida a la central su porcentaje de comisión sobre los domicilios entregados.
            </p>
          </div>
          <span className="text-xs font-extrabold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 border border-slate-300">
            {summaries.length} repartidores
          </span>
        </div>

        {/* Vista de Tarjetas Compactas en Móvil (< md) para lectura perfecta en 390x844 */}
        <div className="md:hidden divide-y-2 divide-slate-200">
          {summaries.map((item) => {
            const pct = Math.round(item.driver.commission_rate * 100);
            return (
              <div key={item.driver.id} className="p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-sm text-[#0F172A]">
                      {item.driver.full_name}
                    </div>
                    <div className="text-xs font-semibold text-slate-600">
                      {item.driver.vehicle_plate || 'Sin placa'} • Comisión {pct}%
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-xl bg-slate-100 border border-slate-300 text-xs font-black text-[#0F172A]">
                    {item.delivered_count} dom.
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-2">
                    <span className="text-slate-600 font-semibold block">
                      Total Domicilios
                    </span>
                    <span className="font-black text-sm text-[#0F172A]">
                      {formatCOP(item.total_delivery_fees)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-emerald-50 border border-emerald-300 p-2">
                    <span className="text-[#065F46] font-bold block">
                      Comisión Central ({pct}%)
                    </span>
                    <span className="font-black text-sm text-[#059669]">
                      {formatCOP(item.central_commission)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-2">
                    <span className="text-slate-600 font-semibold block">
                      Ganancia Repartidor
                    </span>
                    <span className="font-black text-sm text-[#0F172A]">
                      {formatCOP(item.driver_net_earnings)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-amber-50 border border-amber-300 p-2">
                    <span className="text-[#92400E] font-bold block">
                      Recaudo Productos
                    </span>
                    <span className="font-black text-sm text-[#78350F]">
                      {formatCOP(item.total_cash_collected)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Tabla Completa en Escritorio (>= md) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 border-b-2 border-slate-200 text-xs font-extrabold uppercase tracking-wider text-slate-700">
                <th className="py-3.5 px-4">Repartidor</th>
                <th className="py-3.5 px-3 text-center">Entregados</th>
                <th className="py-3.5 px-4 text-right">Total Domicilios</th>
                <th className="py-3.5 px-4 text-right">Comisión Central</th>
                <th className="py-3.5 px-4 text-right">Ganancia Repartidor</th>
                <th className="py-3.5 px-4 text-right">Efectivo Recaudado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {summaries.map((item) => {
                const pct = Math.round(item.driver.commission_rate * 100);
                return (
                  <tr
                    key={item.driver.id}
                    className="hover:bg-slate-50 transition-colors"
                  >
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-[#0F172A]">
                          {item.driver.full_name}
                        </span>
                        {item.driver.vehicle_plate && (
                          <span className="px-2 py-0.5 rounded bg-amber-100 border border-amber-400 font-mono text-xs font-black text-[#0F172A]">
                            {item.driver.vehicle_plate}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-semibold text-slate-600">
                        Tel: {item.driver.phone || 'Sin teléfono'} • Tarifa central:{' '}
                        {pct}%
                      </div>
                    </td>

                    <td className="py-3.5 px-3 text-center">
                      <span className="inline-flex items-center justify-center min-w-8 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-300 font-black text-xs text-[#0F172A]">
                        {item.delivered_count}
                      </span>
                    </td>

                    <td className="py-3.5 px-4 text-right font-extrabold text-[#0F172A]">
                      {formatCOP(item.total_delivery_fees)}
                    </td>

                    <td className="py-3.5 px-4 text-right">
                      <span className="font-black text-[#059669]">
                        {formatCOP(item.central_commission)}
                      </span>
                      <span className="block text-[11px] font-bold text-slate-600">
                        ({pct}%)
                      </span>
                    </td>

                    <td className="py-3.5 px-4 text-right font-extrabold text-[#0F172A]">
                      {formatCOP(item.driver_net_earnings)}
                    </td>

                    <td className="py-3.5 px-4 text-right font-extrabold text-[#78350F]">
                      {formatCOP(item.total_cash_collected)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-[#0F172A] text-white font-black text-sm">
                <td className="py-3.5 px-4">TOTALES DEL DÍA ({selectedDate})</td>
                <td className="py-3.5 px-3 text-center">
                  {totals.deliveredCount}
                </td>
                <td className="py-3.5 px-4 text-right">
                  {formatCOP(totals.totalFees)}
                </td>
                <td className="py-3.5 px-4 text-right text-emerald-400">
                  {formatCOP(totals.centralCommission)}
                </td>
                <td className="py-3.5 px-4 text-right">
                  {formatCOP(totals.driverNet)}
                </td>
                <td className="py-3.5 px-4 text-right text-amber-300">
                  {formatCOP(totals.cashCollected)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Bitácora Auditable de Pedidos Entregados en la Fecha */}
      <section className="bg-white border-2 border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
        {(() => {
          const suspiciousCountOnDate = deliveredOrdersOnDate.filter(
            (ord) =>
              analyzeOrderSuspicion(ord, orderIntegrityMap[ord.id]).isSuspicious
          ).length;

          return (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-extrabold text-[#0F172A]">
                  Detalle de Domicilios Entregados ({deliveredOrdersOnDate.length})
                </h2>
                {suspiciousCountOnDate > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-red-100 border border-red-300 text-[#991B1B] text-xs font-black">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    {suspiciousCountOnDate}{' '}
                    {suspiciousCountOnDate === 1 ? 'sospechosa' : 'sospechosas'}
                  </span>
                )}
              </div>
              <span className="text-xs font-semibold text-slate-600">
                Respaldo de auditoría para el cierre diario
              </span>
            </div>
          );
        })()}

        {deliveredOrdersOnDate.length === 0 ? (
          <div className="rounded-xl bg-slate-50 border border-dashed border-slate-300 p-6 text-center text-xs sm:text-sm font-bold text-slate-600">
            No hay domicilios marcados como entregados en la fecha {selectedDate}.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {deliveredOrdersOnDate.map((ord) => {
              const drv = ord.driver_id ? driversById.get(ord.driver_id) : null;
              const audit = orderIntegrityMap[ord.id];
              const suspicion = analyzeOrderSuspicion(ord, audit);

              return (
                <div
                  key={ord.id}
                  className={`py-3 px-2 -mx-2 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                    suspicion.isSuspicious
                      ? suspicion.severity === 'high'
                        ? 'bg-red-50/80'
                        : 'bg-amber-50/80'
                      : ''
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-mono font-extrabold">
                        {ord.order_code}
                      </span>
                      <span className="font-bold text-slate-600">
                        Entregado {formatColombiaTime(ord.delivered_at || ord.created_at)}
                      </span>
                      {drv && (
                        <span className="font-extrabold text-[#0F172A]">
                          • {drv.full_name}{' '}
                          {drv.vehicle_plate ? `(${drv.vehicle_plate})` : ''}
                        </span>
                      )}

                      {suspicion.isSuspicious ? (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-black border ${
                            suspicion.severity === 'high'
                              ? 'bg-red-100 text-[#991B1B] border-red-300'
                              : 'bg-amber-100 text-[#78350F] border-amber-400'
                          }`}
                        >
                          <ShieldAlert className="w-3 h-3" />
                          Sospechosa
                        </span>
                      ) : suspicion.forcedByAdmin ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-slate-200 text-slate-800 border border-slate-300">
                          Confirmado por central
                        </span>
                      ) : audit?.delivery &&
                        !audit.delivery.gps_simulated &&
                        audit.delivery.distance_to_target_m !== null ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-50 text-[#065F46] border border-emerald-300">
                          <ShieldCheck className="w-3 h-3" />
                          GPS OK ({formatDistanceMeters(audit.delivery.distance_to_target_m)}
                          {suspicion.totalDurationSec !== null
                            ? ` · ${formatDurationShort(suspicion.totalDurationSec)}`
                            : ''}
                          )
                        </span>
                      ) : null}
                    </div>
                    <p className="text-slate-700 font-medium">
                      {ord.pickup_address} &rarr; {ord.delivery_address}
                    </p>
                    {suspicion.isSuspicious && (
                      <p className="text-[11px] font-bold text-[#991B1B]">
                        Motivo: {suspicion.reasons.join(' · ')}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right">
                      <span className="block font-black text-sm text-[#059669]">
                        {formatCOP(ord.delivery_fee)}
                      </span>
                      {ord.cash_to_collect > 0 && (
                        <span className="block text-[11px] font-bold text-[#92400E]">
                          Recaudo: {formatCOP(ord.cash_to_collect)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
