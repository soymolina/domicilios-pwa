'use client';

import React, { useRef } from 'react';
import {
  CheckCircle2,
  KeyRound,
  LogOut,
  MapPin,
  ShieldAlert,
  User,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import type { Profile } from '@/types/database';
import { formatCOP } from '@/lib/format';

export type DriverDrawerView = 'home' | 'earnings' | 'profile';

interface DriverSideDrawerProps {
  open: boolean;
  onClose: () => void;
  driver: Profile;
  hasActiveOrder?: boolean;
  todayNetEarnings: number;
  todayDeliveredCount: number;
  activeView: DriverDrawerView;
  onSelectView: (view: DriverDrawerView) => void;
  autoAccept: boolean;
  onToggleAutoAccept: () => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
}

function getDriverInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'NX';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

export function DriverSideDrawer({
  open,
  onClose,
  driver,
  hasActiveOrder = false,
  todayNetEarnings,
  todayDeliveredCount,
  activeView,
  onSelectView,
  autoAccept,
  onToggleAutoAccept,
  onOpenChangePassword,
  onLogout,
}: DriverSideDrawerProps) {
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const isSuspended = driver.is_active === false;
  const commissionPct = Math.round(
    (Number.isFinite(driver.commission_rate) ? driver.commission_rate : 0.2) *
      100
  );

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (dx < -45 && Math.abs(dy) < 60) {
      onClose();
    }
  };

  return (
    <div
      aria-hidden={!open}
      className={`fixed inset-0 z-50 transition-opacity duration-200 ${
        open
          ? 'pointer-events-auto opacity-100'
          : 'pointer-events-none opacity-0'
      }`}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Fondo oscuro */}
      <div
        role="presentation"
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-[1px]"
      />

      {/* Panel lateral izquierdo */}
      <aside
        aria-label="Menú principal del repartidor"
        className={`relative flex h-full w-[82%] max-w-[310px] flex-col bg-white shadow-2xl transition-transform duration-200 ease-out ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Cabecera Nexa */}
        <div className="bg-slate-950 px-4 pt-5 pb-4 text-white">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-base font-black text-white shadow-md">
                {getDriverInitials(driver.full_name)}
              </div>
              <div className="min-w-0">
                <p className="truncate text-base font-black leading-tight text-white">
                  {driver.full_name}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {driver.vehicle_plate && (
                    <span className="rounded-md bg-amber-300 px-1.5 py-0.5 text-[11px] font-black text-slate-950">
                      {driver.vehicle_plate}
                    </span>
                  )}
                  <span className="text-xs font-bold text-slate-300">
                    Comisión {commissionPct}%
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar menú"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="mt-3 space-y-1 text-xs font-semibold text-slate-300">
            {driver.phone && <p className="truncate">Tel: {driver.phone}</p>}
            {driver.email && <p className="truncate">{driver.email}</p>}
          </div>

          <div className="mt-3 flex items-center justify-between gap-2">
            {isSuspended ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-black text-white">
                <ShieldAlert className="h-3.5 w-3.5" />
                Cuenta suspendida
              </span>
            ) : driver.is_online ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/50 px-2.5 py-1 text-[11px] font-black text-emerald-300">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                Conectado en línea
              </span>
            ) : hasActiveOrder ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 border border-amber-400/50 px-2.5 py-1 text-[11px] font-black text-amber-300">
                <span className="h-2 w-2 rounded-full bg-amber-400" />
                En servicio · Sin más pedidos
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-800 px-2.5 py-1 text-[11px] font-black text-slate-300">
                <span className="h-2 w-2 rounded-full bg-slate-400" />
                Desconectado
              </span>
            )}
            <span className="text-[11px] font-black uppercase tracking-wider text-emerald-400">
              Mensajería Nexa
            </span>
          </div>
        </div>

        {/* Resumen rápido diario */}
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                Ganancia neta hoy
              </p>
              <p className="text-xl font-black text-emerald-700">
                {formatCOP(todayNetEarnings)}
              </p>
            </div>
            <div className="text-right">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                Entregados
              </p>
              <p className="inline-flex items-center gap-1 text-base font-black text-slate-900">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                {todayDeliveredCount}
              </p>
            </div>
          </div>
        </div>

        {/* Navegación */}
        <nav
          aria-label="Opciones de cuenta"
          className="flex-1 overflow-y-auto px-3 py-3 space-y-1.5"
        >
          <button
            type="button"
            onClick={() => {
              onSelectView('home');
              onClose();
            }}
            className={`flex min-h-[52px] w-full items-center gap-3 rounded-2xl px-3.5 text-left text-sm font-black transition cursor-pointer ${
              activeView === 'home'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-800 hover:bg-slate-100'
            }`}
          >
            <MapPin
              className={`h-5 w-5 shrink-0 ${
                activeView === 'home' ? 'text-emerald-400' : 'text-slate-600'
              }`}
            />
            <span>Inicio / Mapa en Vivo</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('profile');
              onClose();
            }}
            className={`flex min-h-[52px] w-full items-center gap-3 rounded-2xl px-3.5 text-left text-sm font-black transition cursor-pointer ${
              activeView === 'profile'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-800 hover:bg-slate-100'
            }`}
          >
            <User
              className={`h-5 w-5 shrink-0 ${
                activeView === 'profile' ? 'text-emerald-400' : 'text-slate-600'
              }`}
            />
            <span>Mi Perfil</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('earnings');
              onClose();
            }}
            className={`flex min-h-[52px] w-full items-center justify-between gap-2 rounded-2xl px-3.5 text-left text-sm font-black transition cursor-pointer ${
              activeView === 'earnings'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-800 hover:bg-slate-100'
            }`}
          >
            <span className="flex items-center gap-3">
              <Wallet
                className={`h-5 w-5 shrink-0 ${
                  activeView === 'earnings'
                    ? 'text-emerald-400'
                    : 'text-emerald-700'
                }`}
              />
              <span>Mis Ganancias de Hoy</span>
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-black ${
                activeView === 'earnings'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {formatCOP(todayNetEarnings)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenChangePassword();
            }}
            className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl px-3.5 text-left text-sm font-black text-slate-800 transition hover:bg-slate-100 cursor-pointer"
          >
            <KeyRound className="h-5 w-5 shrink-0 text-amber-600" />
            <span>Cambiar Clave</span>
          </button>

          {/* Interruptor Autoaceptación */}
          <div className="pt-2">
            <div className="flex min-h-[58px] items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <Zap
                  className={`h-5 w-5 shrink-0 ${
                    autoAccept ? 'text-emerald-600' : 'text-slate-500'
                  }`}
                />
                <div className="min-w-0">
                  <p className="text-sm font-black text-slate-900">
                    Autoaceptación
                  </p>
                  <p className="text-[11px] font-bold text-slate-500">
                    {autoAccept ? 'Activa al instante' : 'Manual (30s)'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={autoAccept}
                aria-label="Alternar autoaceptación de pedidos"
                onClick={onToggleAutoAccept}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                  autoAccept
                    ? 'border-emerald-700 bg-emerald-600'
                    : 'border-slate-400 bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                    autoAccept ? 'translate-x-6' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          </div>
        </nav>

        {/* Pie */}
        <div className="border-t border-slate-200 p-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onLogout();
            }}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 text-sm font-black text-red-700 transition hover:bg-red-100 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            <span>Cerrar Sesión</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
