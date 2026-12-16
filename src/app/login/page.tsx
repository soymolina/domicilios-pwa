'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Bike,
  Building2,
  CheckCircle2,
  Download,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  AlertCircle,
  ArrowRight,
} from 'lucide-react';
import type { Profile } from '@/types/database';
import {
  getCurrentProfile,
  getDrivers,
  isDemoMode,
  loginDemoAsAdmin,
  loginDemoAsDriver,
  resetDemoData,
  signInWithPassword,
  subscribeRealtime,
} from '@/lib/dataService';
import { isInstalledAppContext } from '@/lib/nativeBridge';

export default function LoginPage() {
  const router = useRouter();
  const [demoActive] = useState<boolean>(() => isDemoMode());
  const [drivers, setDrivers] = useState<Profile[]>([]);
  const [currentUser, setCurrentUser] = useState<Profile | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [checkingSession, setCheckingSession] = useState<boolean>(true);
  const [hideApkDownload, setHideApkDownload] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const [inactivityNotice, setInactivityNotice] = useState(false);

  const refreshData = async () => {
    const [profile, driverList] = await Promise.all([
      getCurrentProfile(),
      demoActive ? getDrivers() : Promise.resolve<Profile[]>([]),
    ]);
    setCurrentUser(profile);
    setDrivers(driverList);
  };

  useEffect(() => {
    let active = true;
    const params =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search)
        : null;
    const allowSwitch = params?.get('switch') === '1';

    Promise.all([
      getCurrentProfile(),
      demoActive ? getDrivers() : Promise.resolve<Profile[]>([]),
    ])
      .then(([profile, driverList]) => {
        if (!active) return;
        if (profile && !allowSwitch) {
          router.replace(profile.role === 'admin' ? '/admin' : '/driver');
          return;
        }
        setCurrentUser(profile);
        setDrivers(driverList);
        if (!profile && params?.get('reason') === 'inactivity') {
          setInactivityNotice(true);
        }
        setHideApkDownload(isInstalledAppContext());
        setCheckingSession(false);
      })
      .catch(() => {
        if (!active) return;
        setHideApkDownload(isInstalledAppContext());
        setCheckingSession(false);
      });

    const unsubscribe = subscribeRealtime(() => {
      Promise.all([
        getCurrentProfile(),
        demoActive ? getDrivers() : Promise.resolve<Profile[]>([]),
      ])
        .then(([profile, driverList]) => {
          if (!active) return;
          if (profile && !allowSwitch) {
            router.replace(profile.role === 'admin' ? '/admin' : '/driver');
            return;
          }
          setCurrentUser(profile);
          setDrivers(driverList);
        })
        .catch(() => {
          // Ignorar errores transitorios de sincronización
        });
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [demoActive, router]);

  const handleEnterAdminDemo = async () => {
    setErrorMsg(null);
    setLoadingAction('admin-demo');
    try {
      await loginDemoAsAdmin();
      router.replace('/admin');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No fue posible iniciar modo Admin Demo'
      );
      setLoadingAction(null);
    }
  };

  const handleEnterDriverDemo = async (driverId: string) => {
    setErrorMsg(null);
    setLoadingAction(`driver-${driverId}`);
    try {
      await loginDemoAsDriver(driverId);
      router.replace('/driver');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No fue posible iniciar sesión como repartidor'
      );
      setLoadingAction(null);
    }
  };

  const handleResetDemo = async () => {
    setErrorMsg(null);
    setLoadingAction('reset-demo');
    try {
      await resetDemoData();
      await refreshData();
      setStatusToast('Datos de prueba restablecidos correctamente.');
      setTimeout(() => setStatusToast(null), 3500);
    } finally {
      setLoadingAction(null);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.trim() || !password.trim()) {
      setErrorMsg('Ingresa tu correo electrónico y contraseña.');
      return;
    }

    setLoadingAction('password-login');
    try {
      const { profile, error } = await signInWithPassword(email.trim(), password);
      if (error || !profile) {
        setErrorMsg(error || 'Credenciales inválidas.');
        setLoadingAction(null);
        return;
      }
      router.replace(profile.role === 'admin' ? '/admin' : '/driver');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Error al iniciar sesión.'
      );
      setLoadingAction(null);
    }
  };

  if (checkingSession) {
    return (
      <main className="min-h-screen bg-[#F8FAFC] text-[#0F172A] px-4 py-10 flex items-center justify-center">
        <div className="w-full max-w-sm rounded-3xl border-2 border-slate-200 bg-white p-6 text-center shadow-sm space-y-3">
          <div className="mx-auto flex h-14 w-14 animate-pulse items-center justify-center rounded-2xl bg-[#059669] text-white shadow-sm">
            <Bike className="h-8 w-8" strokeWidth={2.4} />
          </div>
          <h1 className="text-lg font-extrabold text-[#0F172A]">
            Mensajería Nexa
          </h1>
          <p className="text-sm font-bold text-slate-600">
            Abriendo tu sesión...
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#F8FAFC] text-[#0F172A] py-8 px-4 sm:px-6 lg:px-8 flex flex-col justify-center">
      <div className={`${demoActive ? 'max-w-5xl' : 'max-w-md'} mx-auto w-full space-y-5`}>
        {/* Encabezado Principal */}
        <header className="bg-white border-2 border-slate-200 rounded-2xl p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-[#059669] text-white flex items-center justify-center shrink-0 shadow-sm">
              <Bike className="w-8 h-8" strokeWidth={2.4} />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight text-[#0F172A]">
                Mensajería Nexa
              </h1>
              <p className="text-sm text-slate-600 mt-0.5 font-medium">
                Gestión y despacho de domicilios en tiempo real.
              </p>
            </div>
          </div>

          {(demoActive || !hideApkDownload) && (
            <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
              {demoActive && (
                <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold bg-amber-50 text-[#B45309] border-2 border-amber-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#D97706]" />
                  Modo Demo en Vivo Activo
                </span>
              )}
              {!hideApkDownload && (
                <a
                  href="/downloads/MensajeriaNexa-Repartidor.apk"
                  download="MensajeriaNexa-Repartidor.apk"
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border-2 border-[#059669] bg-emerald-50 hover:bg-emerald-100 text-[#065F46] text-xs sm:text-sm font-extrabold transition-colors"
                >
                  <Smartphone className="w-4 h-4 text-[#059669]" />
                  <span>Descargar App Android (.apk)</span>
                  <Download className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}
        </header>

        {/* Sesión activa actual (acceso directo si ingresó con ?switch=1) */}
        {currentUser && (
          <div className="bg-emerald-50 border-2 border-[#059669] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-6 h-6 text-[#059669] shrink-0" />
              <div>
                <p className="text-sm font-bold text-[#0F172A]">
                  Sesión activa en esta pestaña: {currentUser.full_name}
                </p>
                <p className="text-xs font-semibold text-slate-700">
                  Rol: {currentUser.role === 'admin' ? 'Administrador Central' : `Repartidor (${currentUser.vehicle_plate || 'Sin placa'})`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                router.replace(currentUser.role === 'admin' ? '/admin' : '/driver')
              }
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#059669] hover:bg-[#047857] text-white font-extrabold text-sm shadow-sm cursor-pointer transition-colors"
            >
              Continuar a {currentUser.role === 'admin' ? 'Panel Central' : 'App Repartidor'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Mensajes de estado o error */}
        {inactivityNotice && !currentUser && (
          <div
            role="status"
            className="bg-amber-50 border-2 border-[#D97706] text-[#92400E] rounded-2xl p-4 flex items-start gap-3 font-bold text-sm"
          >
            <AlertCircle className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
            <span>
              Tu sesión se cerró automáticamente tras 60 minutos de inactividad.
            </span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="bg-red-50 border-2 border-[#DC2626] text-[#991B1B] rounded-2xl p-4 flex items-start gap-3 font-bold text-sm"
          >
            <AlertCircle className="w-5 h-5 text-[#DC2626] shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {statusToast && (
          <div
            role="status"
            className="bg-emerald-50 border-2 border-[#059669] text-[#065F46] rounded-2xl p-4 flex items-center gap-3 font-bold text-sm"
          >
            <CheckCircle2 className="w-5 h-5 text-[#059669] shrink-0" />
            <span>{statusToast}</span>
          </div>
        )}

        <div
          className={
            demoActive
              ? 'grid grid-cols-1 lg:grid-cols-12 gap-6 items-start'
              : 'w-full'
          }
        >
          {/* Columna Izquierda (7 cols): Modo Demo Rápido (solo cuando no hay Supabase configurado) */}
          {demoActive && (
            <section className="lg:col-span-7 bg-white border-2 border-slate-300 rounded-2xl p-5 sm:p-6 shadow-sm space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-100 pb-4">
                <div>
                  <span className="inline-block text-xs font-extrabold uppercase tracking-wider text-[#059669] bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg mb-1.5">
                    Acceso Instantáneo • Prueba Multi-Pestaña
                  </span>
                  <h2 className="text-xl font-extrabold text-[#0F172A]">
                    Modo Demo Rápido en Tiempo Real
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={handleResetDemo}
                  disabled={loadingAction !== null}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border-2 border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-bold cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      loadingAction === 'reset-demo' ? 'animate-spin' : ''
                    }`}
                  />
                  Restablecer datos demo
                </button>
              </div>

              {/* 1. Acceso Administrador Central */}
              <div className="space-y-2.5">
                <p className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                  1. Operador de Central / Despacho y Cuadre de Caja
                </p>
                <button
                  type="button"
                  onClick={handleEnterAdminDemo}
                  disabled={loadingAction !== null}
                  className="w-full flex items-center justify-between gap-4 p-4 sm:p-5 rounded-2xl bg-[#0F172A] hover:bg-slate-800 text-white font-extrabold text-left shadow-sm cursor-pointer disabled:opacity-60 transition-colors"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-12 h-12 rounded-xl bg-[#059669] text-white flex items-center justify-center shrink-0">
                      <Building2 className="w-6 h-6" />
                    </div>
                    <div>
                      <div className="text-base sm:text-lg font-extrabold">
                        Entrar como Administrador Central
                      </div>
                      <div className="text-xs sm:text-sm text-slate-300 font-medium">
                        Publicar pedidos, mapa Leaflet, monitor 2 min y cuadre diario (/admin)
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-6 h-6 text-emerald-400 shrink-0" />
                </button>
              </div>

              {/* 2. Selector de Repartidores Demo */}
              <div className="space-y-3 pt-1">
                <p className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                  2. App Móvil del Repartidor (elige un domiciliario)
                </p>

                <div className="space-y-2.5">
                  {drivers.map((driver) => (
                    <div
                      key={driver.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl border-2 border-slate-200 hover:border-[#059669] bg-[#F8FAFC] transition-colors"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-extrabold text-base text-[#0F172A]">
                            {driver.full_name}
                          </span>
                          {driver.vehicle_plate && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-100 border border-amber-400 text-[#0F172A] font-mono font-extrabold text-xs">
                              {driver.vehicle_plate}
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold ${
                              driver.is_online
                                ? 'bg-emerald-100 text-[#065F46] border border-emerald-400'
                                : 'bg-slate-200 text-slate-700 border border-slate-300'
                            }`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full ${
                                driver.is_online ? 'bg-[#059669]' : 'bg-slate-500'
                              }`}
                            />
                            {driver.is_online ? 'Conectado' : 'Desconectado'}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-slate-600">
                          Tel: {driver.phone || 'Sin teléfono'} • Comisión central:{' '}
                          {Math.round(driver.commission_rate * 100)}%
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleEnterDriverDemo(driver.id)}
                        disabled={loadingAction !== null}
                        className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#059669] hover:bg-[#047857] text-white font-extrabold text-sm shrink-0 cursor-pointer disabled:opacity-60 transition-colors"
                      >
                        <Bike className="w-4 h-4" />
                        {loadingAction === `driver-${driver.id}`
                          ? 'Abriendo...'
                          : 'Abrir App Repartidor'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl bg-amber-50 border-2 border-amber-300 p-3.5 text-xs sm:text-sm text-slate-900 font-medium">
                <strong className="font-extrabold text-[#B45309]">
                  Consejo de prueba en vivo:
                </strong>{' '}
                Abre <strong>/admin</strong> en una pestaña y <strong>/driver</strong> en otra
                pestaña. Cada pestaña conserva su propio usuario y sincroniza pedidos,
                ofertas de 25 segundos y estados al instante.
              </div>
            </section>
          )}

          {/* Formulario Email / Contraseña Supabase */}
          <section
            className={`${
              demoActive ? 'lg:col-span-5' : ''
            } bg-white border-2 border-slate-200 rounded-2xl p-5 sm:p-6 shadow-sm space-y-5`}
          >
            <div className="flex items-center gap-3 border-b-2 border-slate-100 pb-4">
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-[#0F172A] flex items-center justify-center">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-[#0F172A]">
                  Ingreso con Correo y Contraseña
                </h2>
                <p className="text-xs font-semibold text-slate-600">
                  {demoActive
                    ? 'Autenticación Supabase Auth (compatible con cuentas demo)'
                    : 'Acceso para administradores y repartidores'}
                </p>
              </div>
            </div>

            <form onSubmit={handlePasswordLogin} className="space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-sm font-extrabold text-[#0F172A] mb-1.5"
                >
                  Correo electrónico
                </label>
                <div className="relative">
                  <Mail className="w-5 h-5 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={demoActive ? 'central@domicentral.co' : 'tu@correo.com'}
                    className="w-full pl-11 pr-4 py-3.5 rounded-xl border-2 border-slate-300 bg-white text-[#0F172A] font-semibold text-base placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-sm font-extrabold text-[#0F172A] mb-1.5"
                >
                  Contraseña
                </label>
                <div className="relative">
                  <Lock className="w-5 h-5 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-11 pr-4 py-3.5 rounded-xl border-2 border-slate-300 bg-white text-[#0F172A] font-semibold text-base placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loadingAction !== null}
                className="w-full py-4 px-5 rounded-xl bg-[#059669] hover:bg-[#047857] text-white font-extrabold text-base shadow-sm cursor-pointer disabled:opacity-60 transition-colors"
              >
                {loadingAction === 'password-login'
                  ? 'Verificando cuenta...'
                  : 'Iniciar Sesión'}
              </button>
            </form>

            {demoActive && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5 text-xs text-slate-700">
                <p className="font-extrabold text-[#0F172A]">
                  Cuentas preconfiguradas (Seed / Demo):
                </p>
                <p>
                  • <strong>Admin:</strong>{' '}
                  <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200">
                    central@domicentral.co
                  </code>
                </p>
                <p>
                  • <strong>Repartidor 1:</strong>{' '}
                  <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200">
                    jhon.mendez@domicentral.co
                  </code>
                </p>
                <p>
                  • <strong>Repartidor 2:</strong>{' '}
                  <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200">
                    camila.rojas@domicentral.co
                  </code>
                </p>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
