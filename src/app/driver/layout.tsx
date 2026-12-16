'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Bike,
  Building2,
  LogIn,
  ShieldAlert,
  Users,
} from 'lucide-react';
import {
  DriverSessionProvider,
  useDriverSession,
} from '@/components/driver/DriverSessionContext';
import { unlockAudioContext } from '@/components/driver/alertSound';

function DriverLayoutShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const {
    currentProfile,
    driver,
    demoDrivers,
    demoMode,
    loadingSession,
    switchingDriver,
    activateDemoDriver,
  } = useDriverSession();

  useEffect(() => {
    if (!demoMode && !loadingSession && !currentProfile) {
      router.replace('/login');
    }
  }, [demoMode, loadingSession, currentProfile, router]);

  if (loadingSession) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] px-4 py-10 text-[#0F172A]">
        <div className="mx-auto max-w-md rounded-3xl border-2 border-slate-300 bg-white p-6 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 animate-pulse items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
            <Bike className="h-6 w-6" />
          </div>
          <p className="mt-3 text-base font-extrabold text-slate-900">
            Cargando App del Repartidor...
          </p>
        </div>
      </div>
    );
  }

  // Guardia de acceso cuando no hay sesión de repartidor activa
  if (!driver) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] px-4 py-8 text-[#0F172A]">
        <div className="mx-auto max-w-md space-y-5">
          <div className="rounded-3xl border-2 border-slate-300 bg-white p-6 shadow-md">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white">
                <Bike className="h-7 w-7" />
              </div>
              <div>
                <h1 className="text-xl font-black text-slate-950">
                  App Móvil del Repartidor
                </h1>
                <p className="text-sm font-bold text-slate-600">
                  Acceso exclusivo para domiciliarios
                </p>
              </div>
            </div>

            {currentProfile && currentProfile.role !== 'driver' && (
              <div className="mt-4 flex items-start gap-2.5 rounded-2xl border-2 border-amber-400 bg-amber-50 p-3.5 text-sm font-bold text-amber-950">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                <div>
                  Sesión actual detectada como{' '}
                  <strong>Administrador ({currentProfile.full_name})</strong>.
                  Elige un repartidor abajo o cambia de cuenta en login.
                </div>
              </div>
            )}

            {demoMode && (
              <div className="mt-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase tracking-wider text-emerald-800">
                    Modo Demo — Activar Repartidor en 1 Clic
                  </span>
                </div>

                <div className="space-y-2.5">
                  {demoDrivers.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={switchingDriver}
                      onClick={() => {
                        void unlockAudioContext();
                        void activateDemoDriver(item.id);
                      }}
                      className="flex min-h-[60px] w-full items-center justify-between gap-3 rounded-2xl border-2 border-slate-300 bg-slate-50 px-4 py-3 text-left transition active:scale-[0.99] hover:border-emerald-600 hover:bg-emerald-50/60 disabled:opacity-60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-base font-black text-slate-950">
                            {item.full_name}
                          </span>
                          {item.vehicle_plate && (
                            <span className="rounded-md bg-amber-300 px-2 py-0.5 text-xs font-black text-slate-950">
                              {item.vehicle_plate}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs font-bold text-slate-600">
                          {item.is_online
                            ? '● Conectado en turno'
                            : '○ Desconectado'}{' '}
                          · Comisión {Math.round(item.commission_rate * 100)}%
                        </p>
                      </div>
                      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
                        <ArrowRight className="h-5 w-5" />
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-5 border-t border-slate-200 pt-4 flex flex-col gap-2.5">
              <Link
                href="/login?switch=1"
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 px-4 py-3 text-base font-extrabold text-white transition hover:bg-slate-800"
              >
                <LogIn className="h-5 w-5" />
                <span>Ir a Iniciar Sesión (/login)</span>
              </Link>

              {demoMode && (
                <Link
                  href="/admin"
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-slate-300 bg-white px-4 py-2.5 text-sm font-extrabold text-slate-800 transition hover:bg-slate-100"
                >
                  <Building2 className="h-4 w-4" />
                  <span>Ir al Panel Central (/admin)</span>
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex h-[100dvh] flex-col overflow-hidden bg-[#F8FAFC] text-[#0F172A]"
      onPointerDown={() => {
        // Desbloquea AudioContext de forma transparente al primer toque en la pantalla móvil
        void unlockAudioContext();
      }}
    >
      {/* Barra superior discreta de Modo Demo para cambiar de repartidor en 1 clic */}
      {demoMode && (
        <div className="shrink-0 border-b border-slate-800 bg-slate-900 text-white">
          <div className="mx-auto flex max-w-lg flex-wrap items-center justify-between gap-2 px-3 py-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-500 px-2 py-0.5 text-[11px] font-black uppercase text-slate-950">
                <Users className="h-3 w-3" />
                Demo
              </span>
              <label htmlFor="demo-driver-switcher" className="sr-only">
                Cambiar repartidor demo
              </label>
              <select
                id="demo-driver-switcher"
                aria-label="Cambiar repartidor demo"
                disabled={switchingDriver}
                value={driver.id}
                onChange={(e) => {
                  void activateDemoDriver(e.target.value);
                }}
                className="min-w-0 flex-1 truncate rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-extrabold text-white focus:border-emerald-400"
              >
                {demoDrivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.full_name} ({d.vehicle_plate || 'Sin placa'}) —{' '}
                    {d.is_online ? 'Conectado' : 'Off'}
                  </option>
                ))}
              </select>
            </div>

            <Link
              href="/admin"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-extrabold text-slate-200 transition hover:bg-slate-700"
            >
              <Building2 className="h-3.5 w-3.5 text-emerald-400" />
              <span>Central</span>
            </Link>
          </div>
        </div>
      )}

      <div className="relative mx-auto flex min-h-0 w-full max-w-lg flex-1 flex-col overflow-hidden bg-[#F8FAFC] sm:border-x sm:border-slate-200 sm:shadow-xl">
        {children}
      </div>
    </div>
  );
}

export default function DriverLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <DriverSessionProvider>
      <DriverLayoutShell>{children}</DriverLayoutShell>
    </DriverSessionProvider>
  );
}
