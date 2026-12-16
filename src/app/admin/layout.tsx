'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bike,
  Building2,
  Calculator,
  LogIn,
  LogOut,
  Map as MapIcon,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Volume2,
} from 'lucide-react';
import type { Profile } from '@/types/database';
import {
  getCurrentProfile,
  isDemoMode,
  loginDemoAsAdmin,
  signOutUser,
  subscribeRealtime,
} from '@/lib/dataService';
import { AdminsManagerModal } from '@/components/admin/AdminsManagerModal';
import { SoundSettingsModal } from '@/components/admin/SoundSettingsModal';

const INACTIVITY_TIMEOUT_MS = 60 * 60 * 1000;

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [demoMode] = useState<boolean>(() => isDemoMode());
  const [profile, setProfile] = useState<Profile | null>(null);
  const [checking, setChecking] = useState<boolean>(true);
  const [activatingDemo, setActivatingDemo] = useState<boolean>(false);
  const [showAdminsModal, setShowAdminsModal] = useState<boolean>(false);
  const [showSoundModal, setShowSoundModal] = useState<boolean>(false);

  useEffect(() => {
    let mounted = true;

    const loadSession = () => {
      getCurrentProfile()
        .then((current) => {
          if (!mounted) return;
          setProfile(current);
          setChecking(false);
        })
        .catch(() => {
          if (!mounted) return;
          setProfile(null);
          setChecking(false);
        });
    };

    loadSession();
    const unsubscribe = subscribeRealtime(() => {
      loadSession();
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const activeProfileId = profile?.id ?? null;
  const activeProfileRole = profile?.role ?? null;

  useEffect(() => {
    if (!activeProfileId || activeProfileRole !== 'admin') return;

    let lastActivityAt = Date.now();
    let timeoutId: number | null = null;
    let loggedOut = false;

    const clearTimer = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    const triggerLogout = () => {
      if (loggedOut) return;
      loggedOut = true;
      clearTimer();
      void signOutUser().finally(() => {
        setProfile(null);
        router.push('/login?reason=inactivity');
      });
    };

    const scheduleTimer = () => {
      clearTimer();
      timeoutId = window.setTimeout(triggerLogout, INACTIVITY_TIMEOUT_MS);
    };

    const handleActivity = () => {
      const now = Date.now();
      if (now - lastActivityAt >= 5000) {
        lastActivityAt = now;
        scheduleTimer();
      }
    };

    const handleVisibilityChange = () => {
      if (
        !document.hidden &&
        Date.now() - lastActivityAt >= INACTIVITY_TIMEOUT_MS
      ) {
        triggerLogout();
      }
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'click',
    ];

    activityEvents.forEach((evt) => {
      window.addEventListener(evt, handleActivity, { passive: true });
    });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    scheduleTimer();

    return () => {
      clearTimer();
      activityEvents.forEach((evt) => {
        window.removeEventListener(evt, handleActivity);
      });
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activeProfileId, activeProfileRole, router]);

  const handleActivateAdminDemo = async () => {
    setActivatingDemo(true);
    try {
      const adminProfile = await loginDemoAsAdmin();
      setProfile(adminProfile);
      setChecking(false);
    } finally {
      setActivatingDemo(false);
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    setProfile(null);
    router.push('/login');
  };

  if (checking) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex items-center justify-center p-6">
        <div className="bg-white border-2 border-slate-200 rounded-2xl p-6 shadow-sm text-center max-w-sm w-full space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 border-2 border-emerald-300 text-[#059669] flex items-center justify-center mx-auto animate-pulse">
            <Building2 className="w-6 h-6" />
          </div>
          <p className="text-base font-extrabold text-[#0F172A]">
            Verificando acceso de Central...
          </p>
          <p className="text-xs font-semibold text-slate-600">
            Cargando sesión de operador Mensajería Nexa
          </p>
        </div>
      </div>
    );
  }

  if (!profile || profile.role !== 'admin' || profile.is_active === false) {
    return (
      <main className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex items-center justify-center p-4 sm:p-6">
        <div className="bg-white border-2 border-slate-300 rounded-2xl p-6 sm:p-8 shadow-sm max-w-lg w-full space-y-5">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 border-2 border-amber-400 text-[#B45309] flex items-center justify-center shrink-0">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <span className="inline-block text-xs font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-300 mb-1.5">
                Acceso Restringido • Solo Rol Admin
              </span>
              <h1 className="text-xl sm:text-2xl font-extrabold text-[#0F172A]">
                Panel Exclusivo de la Central
              </h1>
              <p className="text-sm font-medium text-slate-700 mt-1">
                {profile?.role === 'admin' && profile.is_active === false
                  ? `Tu cuenta de administrador (${profile.full_name}) está suspendida. Comunícate con la central principal para habilitarla.`
                  : profile
                  ? `Actualmente tienes activa una sesión de repartidor (${profile.full_name}). Para gestionar despacho y cuadre de caja necesitas ingresar como Administrador.`
                  : 'No hay una sesión activa de Administrador en esta pestaña.'}
              </p>
            </div>
          </div>

          <div className="space-y-3 pt-1">
            {demoMode && (
              <button
                type="button"
                onClick={handleActivateAdminDemo}
                disabled={activatingDemo}
                className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-4 rounded-xl bg-[#059669] hover:bg-[#047857] text-white font-extrabold text-base shadow-sm cursor-pointer disabled:opacity-60 transition-colors"
              >
                <Sparkles className="w-5 h-5" />
                {activatingDemo
                  ? 'Activando sesión Admin...'
                  : 'Activar sesión Admin Demo'}
              </button>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Link
                href="/login?switch=1"
                className="inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl bg-[#0F172A] hover:bg-slate-800 text-white font-extrabold text-sm text-center transition-colors"
              >
                <LogIn className="w-4 h-4" />
                Ir a Inicio de Sesión
              </Link>

              <Link
                href="/driver"
                className="inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl border-2 border-slate-300 bg-slate-50 hover:bg-slate-100 text-[#0F172A] font-extrabold text-sm text-center transition-colors"
              >
                <Bike className="w-4 h-4" />
                Ir a App Repartidor
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const isCentralActive = pathname === '/admin';
  const isMapActive = pathname?.startsWith('/admin/map');
  const isFinancesActive = pathname?.startsWith('/admin/finances');

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      <header className="sticky top-0 z-30 bg-white border-b-2 border-slate-200 shadow-xs">
        <div className="w-full max-w-[1920px] mx-auto px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2">
          {/* Izquierda: Marca, estado en vivo y operador */}
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              href="/admin"
              className="w-8 h-8 rounded-lg bg-[#059669] text-white flex items-center justify-center shrink-0 shadow-xs"
              aria-label="Central Mensajería Nexa"
            >
              <Building2 className="w-4 h-4" />
            </Link>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm sm:text-base font-extrabold tracking-tight text-[#0F172A] whitespace-nowrap">
                  Mensajería Nexa
                </span>
                {demoMode ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-50 text-[#B45309] border border-amber-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#D97706] animate-pulse" />
                    Modo Demo
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-50 text-[#065F46] border border-emerald-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#059669] animate-pulse" />
                    En vivo
                  </span>
                )}
              </div>
              <p className="text-[11px] font-semibold text-slate-600 flex items-center gap-1 truncate">
                <UserCheck className="w-3 h-3 text-[#059669] shrink-0" />
                <span className="truncate">Operador: {profile.full_name}</span>
              </p>
            </div>
          </div>

          {/* Centro: Navegación principal Admin */}
          <nav
            aria-label="Navegación del panel de administración"
            className="flex flex-wrap items-center gap-1.5"
          >
            <Link
              href="/admin"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-extrabold transition-colors ${
                isCentralActive
                  ? 'bg-[#0F172A] text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300'
              }`}
            >
              <Radio
                className={`w-3.5 h-3.5 ${
                  isCentralActive ? 'text-emerald-400' : 'text-slate-600'
                }`}
              />
              Central en Vivo
            </Link>

            <Link
              href="/admin/map"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-extrabold transition-colors ${
                isMapActive
                  ? 'bg-[#0F172A] text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300'
              }`}
            >
              <MapIcon
                className={`w-3.5 h-3.5 ${
                  isMapActive ? 'text-emerald-400' : 'text-slate-600'
                }`}
              />
              Mapa en Vivo
            </Link>

            <Link
              href="/admin/finances"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-extrabold transition-colors ${
                isFinancesActive
                  ? 'bg-[#0F172A] text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300'
              }`}
            >
              <Calculator
                className={`w-3.5 h-3.5 ${
                  isFinancesActive ? 'text-emerald-400' : 'text-slate-600'
                }`}
              />
              Cuadre de Caja
            </Link>
          </nav>

          {/* Derecha: Sonido, Admins, Cambiar usuario y Salir */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowSoundModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border-2 border-slate-300 bg-white hover:bg-slate-100 text-[#0F172A] text-xs font-extrabold cursor-pointer transition-colors"
              title="Configurar sonido de alerta de los repartidores"
            >
              <Volume2 className="w-3.5 h-3.5 text-[#059669]" />
              <span>Sonido</span>
            </button>

            <button
              type="button"
              onClick={() => setShowAdminsModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border-2 border-slate-300 bg-white hover:bg-slate-100 text-[#0F172A] text-xs font-extrabold cursor-pointer transition-colors"
              title="Ver y agregar administradores"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#059669]" />
              <span>Admins</span>
            </button>

            <Link
              href="/login?switch=1"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border-2 border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-extrabold transition-colors"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Cambiar usuario</span>
            </Link>

            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-red-50 hover:border-red-300 text-slate-700 hover:text-[#991B1B] text-xs font-bold cursor-pointer transition-colors"
              title="Cerrar sesión"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Salir</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col w-full max-w-[1920px] mx-auto px-3 sm:px-5 py-2.5 sm:py-3">
        {children}
      </main>

      <AdminsManagerModal
        open={showAdminsModal}
        currentAdminId={profile.id}
        onClose={() => setShowAdminsModal(false)}
      />
      <SoundSettingsModal
        open={showSoundModal}
        onClose={() => setShowSoundModal(false)}
      />
    </div>
  );
}
