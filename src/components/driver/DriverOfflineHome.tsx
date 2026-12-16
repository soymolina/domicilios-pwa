'use client';

import React from 'react';
import {
  ArrowRight,
  Bike,
  CheckCircle2,
  Clock,
  KeyRound,
  MapPin,
  Menu,
  Power,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Wallet,
  Zap,
} from 'lucide-react';
import type { DriverDisconnectReason, Profile } from '@/types/database';
import {
  formatColombiaTime,
  formatCOP,
  getTodayColombiaDateKey,
} from '@/lib/format';
import type { AppPermissionStatus } from '@/lib/nativeBridge';

interface DriverDailySummarySnapshot {
  delivered_count: number;
  total_delivery_fees: number;
  central_commission: number;
  driver_net_earnings: number;
  total_cash_collected: number;
}

interface DriverOfflineHomeProps {
  driver: Profile;
  isSuspended: boolean;
  togglingOnline: boolean;
  refreshing: boolean;
  dailySummary?: DriverDailySummarySnapshot | null;
  autoAccept: boolean;
  appPerms: AppPermissionStatus | null;
  requestingPerms: boolean;
  disconnectNotice?: {
    reason: DriverDisconnectReason;
    message: string;
    at: string;
  } | null;
  onDismissDisconnectNotice?: () => void;
  onOpenMenu: () => void;
  onRefresh: () => void;
  onToggleConnection: () => void;
  onToggleAutoAccept: () => void;
  onOpenEarnings: () => void;
  onOpenChangePassword: () => void;
  onRequestNativePermissions: () => void;
}

export function DriverOfflineHome({
  driver,
  isSuspended,
  togglingOnline,
  refreshing,
  dailySummary,
  autoAccept,
  appPerms,
  requestingPerms,
  disconnectNotice,
  onDismissDisconnectNotice,
  onOpenMenu,
  onRefresh,
  onToggleConnection,
  onToggleAutoAccept,
  onOpenEarnings,
  onOpenChangePassword,
  onRequestNativePermissions,
}: DriverOfflineHomeProps) {
  const firstName =
    driver.full_name.trim().split(/\s+/).filter(Boolean)[0] || 'Repartidor';
  const todayKey = getTodayColombiaDateKey();
  const commissionPct = Math.round(
    (Number.isFinite(driver.commission_rate) ? driver.commission_rate : 0.2) *
      100
  );

  const summary: DriverDailySummarySnapshot = dailySummary ?? {
    delivered_count: 0,
    total_delivery_fees: 0,
    central_commission: 0,
    driver_net_earnings: 0,
    total_cash_collected: 0,
  };

  return (
    <div className="flex h-full flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Barra superior fija */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenMenu}
            aria-label="Abrir menú"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span
            className={`truncate text-base font-black tracking-tight ${
              isSuspended ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {isSuspended ? 'Cuenta suspendida' : 'Estás desconectado'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label="Actualizar datos"
            title="Actualizar estado"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
            />
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={false}
            aria-label="Conectarme para recibir pedidos"
            disabled={togglingOnline}
            onClick={onToggleConnection}
            className={`relative inline-flex h-9 w-16 shrink-0 items-center rounded-full border-2 p-1 transition-colors cursor-pointer disabled:opacity-60 ${
              isSuspended
                ? 'border-red-500 bg-red-200'
                : 'border-slate-800 bg-slate-200 hover:bg-slate-300'
            }`}
          >
            <span className="inline-block h-6 w-6 rounded-full bg-slate-900 shadow-sm" />
          </button>
        </div>
      </header>

      {/* Cuerpo desplazable */}
      <div className="flex-1 overflow-y-auto px-4 py-5 space-y-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-slate-950">
            ¡Hola, {firstName}!
          </h1>
          <p className="mt-1 text-sm font-semibold leading-snug text-slate-600">
            Revisa tu resumen y activa el interruptor cuando estés listo para
            recibir domicilios en Valledupar.
          </p>
        </div>

        {/* Alerta de suspensión */}
        {isSuspended && (
          <section
            role="alert"
            aria-label="Cuenta suspendida por la central"
            className="rounded-3xl border-2 border-red-500 bg-red-50 p-4 text-red-950 shadow-xs space-y-2.5"
          >
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-red-600 text-white">
                <ShieldOff className="h-5 w-5" />
              </span>
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-red-700">
                  Acceso restringido
                </p>
                <h2 className="text-base font-black text-red-950">
                  CUENTA SUSPENDIDA POR LA CENTRAL
                </h2>
                <p className="mt-1 text-xs font-bold text-red-900">
                  Comunícate con la central para habilitar tu cuenta nuevamente y
                  volver a conectarte.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenEarnings}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-red-700 px-3.5 py-2 text-xs font-black text-white hover:bg-red-800 cursor-pointer"
            >
              <Wallet className="h-4 w-4" />
              <span>Ver ganancias y comisión</span>
            </button>
          </section>
        )}

        {/* Alerta de desconexión por inactividad o por la central */}
        {disconnectNotice && !isSuspended && (
          <section
            role="status"
            className="rounded-3xl border-2 border-amber-500 bg-amber-50 p-4 shadow-xs space-y-3"
          >
            <div className="flex items-start gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-600 text-white">
                <Clock className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <p className="text-[11px] font-black uppercase tracking-wider text-amber-900">
                    Turno pausado
                  </p>
                  <span className="text-[11px] font-extrabold text-amber-900">
                    {formatColombiaTime(disconnectNotice.at)}
                  </span>
                </div>
                <h2 className="text-sm font-black text-amber-950">
                  {disconnectNotice.reason === 'inactivity'
                    ? 'Desconectado por inactividad (2 horas)'
                    : 'Desconectado por la central'}
                </h2>
                <p className="mt-1 text-xs font-bold text-slate-800 leading-relaxed">
                  {disconnectNotice.message}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={togglingOnline}
                onClick={onToggleConnection}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#059669] hover:bg-[#047857] px-3.5 py-2 text-xs font-black text-white cursor-pointer disabled:opacity-60 transition-colors"
              >
                <Power className="h-4 w-4" />
                <span>
                  {togglingOnline ? 'Conectando...' : 'Volver a conectarme'}
                </span>
              </button>
              {onDismissDisconnectNotice && (
                <button
                  type="button"
                  onClick={onDismissDisconnectNotice}
                  className="inline-flex min-h-[40px] items-center rounded-xl border border-amber-400 bg-white hover:bg-amber-100 px-3.5 py-2 text-xs font-extrabold text-amber-950 cursor-pointer transition-colors"
                >
                  Entendido
                </button>
              )}
            </div>
          </section>
        )}

        {/* Aviso permisos nativos en APK Android */}
        {appPerms &&
          (appPerms.location !== 'granted' ||
            appPerms.notifications !== 'granted') && (
            <section className="rounded-3xl border-2 border-amber-400 bg-amber-50 p-4 shadow-xs space-y-2.5">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-amber-900">
                    Permisos necesarios en Android
                  </p>
                  <p className="mt-0.5 text-xs font-bold text-slate-800">
                    Autoriza ubicación GPS y notificaciones para recibir alertas
                    en pantalla completa y segundo plano.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={requestingPerms}
                onClick={onRequestNativePermissions}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 px-4 text-xs font-black text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span>
                  {requestingPerms
                    ? 'Solicitando permisos...'
                    : 'Activar permisos de GPS y Alertas'}
                </span>
              </button>
            </section>
          )}

        {/* Tarjeta 1: Balance de hoy */}
        <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                <Wallet className="h-4 w-4" />
              </span>
              <span className="text-sm font-black text-slate-900">
                Balance de hoy
              </span>
            </div>
            <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-extrabold text-slate-600">
              {todayKey}
            </span>
          </div>

          <div>
            <p className="text-4xl font-black tracking-tight text-slate-950">
              {formatCOP(summary.driver_net_earnings)}
            </p>
            <p className="mt-0.5 text-xs font-bold text-slate-500">
              Ganancia neta libre tras descontar {commissionPct}% de central
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-2xl bg-slate-50 p-2.5 border border-slate-200/70">
            <div>
              <p className="text-[10px] font-extrabold uppercase text-slate-500">
                Entregados
              </p>
              <p className="mt-0.5 text-base font-black text-slate-900">
                {summary.delivered_count}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-extrabold uppercase text-slate-500">
                Comisión
              </p>
              <p className="mt-0.5 text-base font-black text-slate-900">
                {formatCOP(summary.central_commission)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-extrabold uppercase text-slate-500">
                Efectivo rec.
              </p>
              <p className="mt-0.5 text-base font-black text-amber-800">
                {formatCOP(summary.total_cash_collected)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
            {isSuspended ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-black text-red-700">
                <ShieldOff className="h-4 w-4" />
                Pausada por central
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-black text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                Cuenta habilitada para recibir pedidos
              </span>
            )}

            <button
              type="button"
              onClick={onOpenEarnings}
              className="inline-flex items-center gap-1 text-xs font-black text-slate-900 hover:text-emerald-700 cursor-pointer"
            >
              <span>Ver detalle de ganancias</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>

        {/* Tarjeta 2: Modo de aceptación */}
        <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  autoAccept
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-900 text-white'
                }`}
              >
                <Zap className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-black text-slate-950">
                    Autoaceptación
                  </p>
                  <span
                    className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                      autoAccept
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {autoAccept ? 'Activada' : 'Manual · 30s'}
                  </span>
                </div>
                <p className="text-xs font-bold text-slate-500">
                  Modo de aceptación de pedidos
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={autoAccept}
              aria-label="Cambiar modo de autoaceptación"
              onClick={onToggleAutoAccept}
              className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border-2 p-0.5 transition-colors cursor-pointer ${
                autoAccept
                  ? 'border-emerald-700 bg-emerald-600'
                  : 'border-slate-400 bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-6 w-6 transform rounded-full bg-white shadow-xs transition-transform ${
                  autoAccept ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <p className="rounded-2xl bg-slate-50 px-3 py-2 text-xs font-semibold leading-snug text-slate-700">
            {autoAccept
              ? 'Los pedidos nuevos se asignan automáticamente con sonido y botón Comenzar.'
              : 'Tienes 30 segundos para Aceptar o Rechazar; si no aceptas, el pedido se oculta 3 minutos.'}
          </p>
        </section>

        {/* Tarjeta 3: Perfil y vehículo */}
        <section className="grid grid-cols-2 gap-3">
          <div className="rounded-3xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-slate-500">
              <Bike className="h-4 w-4 text-emerald-700" />
              <span>Vehículo</span>
            </div>
            <p className="text-base font-black text-slate-950">
              {driver.vehicle_plate || 'Moto activa'}
            </p>
            <p className="text-xs font-bold text-slate-600">
              Comisión central: {commissionPct}%
            </p>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-slate-500">
              <MapPin className="h-4 w-4 text-slate-700" />
              <span>Zona activa</span>
            </div>
            <p className="text-base font-black text-slate-950">Valledupar</p>
            <button
              type="button"
              onClick={onOpenChangePassword}
              className="inline-flex items-center gap-1 text-xs font-black text-emerald-700 hover:text-emerald-800 cursor-pointer"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>Cambiar clave</span>
            </button>
          </div>
        </section>

        {/* Botón CTA principal */}
        <div className="pt-1 pb-2">
          <button
            type="button"
            disabled={togglingOnline || isSuspended}
            onClick={onToggleConnection}
            className="flex min-h-[54px] w-full items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 px-5 text-base font-black text-white shadow-md transition hover:bg-emerald-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 cursor-pointer"
          >
            <Power className="h-5 w-5" />
            <span>
              {isSuspended
                ? 'Cuenta pausada por la central'
                : togglingOnline
                  ? 'Conectando GPS y mapa...'
                  : 'Conectarme ahora'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
