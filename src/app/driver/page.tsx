'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  LocateFixed,
  Power,
  Radio,
  ShieldCheck,
  ShieldOff,
  Wallet,
  X,
} from 'lucide-react';
import type { Order, OrderOffer } from '@/types/database';
import {
  acceptOrder,
  computeDailyFinances,
  getActiveOfferForDriver,
  getAlertSoundConfig,
  getOrders,
  rejectOrderOffer,
  setDriverOnline,
  subscribeRealtime,
  tickNearestOffers,
  updateDriverLocation,
  updateOrderStatus,
} from '@/lib/dataService';
import { DEFAULT_CITY_CENTER, haversineDistanceKm } from '@/lib/geo';
import {
  formatCOP,
  formatColombiaTime,
  getTodayColombiaDateKey,
} from '@/lib/format';
import {
  acquireScreenWakeLock,
  checkAndRequestAppPermissions,
  getCurrentAppPermissions,
  isNativeAndroidApp,
  notifyNewOrderOnDevice,
  startLiveLocationWatch,
  type AppPermissionStatus,
  type LivePosition,
} from '@/lib/nativeBridge';
import { useDriverSession } from '@/components/driver/DriverSessionContext';
import {
  playConnectionTone,
  playNewOrderAlert,
  playStepSuccessTone,
  setActiveAlertSoundConfig,
  unlockAudioContext,
} from '@/components/driver/alertSound';
import { ActiveOrderView } from '@/components/driver/ActiveOrderView';
import { AvailableOrdersView } from '@/components/driver/AvailableOrdersView';
import { DriverEarningsView } from '@/components/driver/DriverEarningsView';

const DriverLiveMap = dynamic(
  () => import('@/components/driver/DriverLiveMap'),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-60 w-full items-center justify-center rounded-3xl border-2 border-slate-300 bg-slate-100 text-xs font-extrabold text-slate-600">
        Cargando mapa en vivo...
      </div>
    ),
  }
);

type DriverTab = 'orders' | 'earnings';
type GpsSourceMode = 'checking' | 'real' | 'simulated';

function getQuickFallbackPosition(
  driverId: string,
  currentLat: number | null,
  currentLng: number | null
): { lat: number; lng: number } {
  if (
    currentLat !== null &&
    Number.isFinite(currentLat) &&
    currentLng !== null &&
    Number.isFinite(currentLng)
  ) {
    return { lat: currentLat, lng: currentLng };
  }
  let hash = 0;
  for (let i = 0; i < driverId.length; i += 1) {
    hash = (hash * 31 + driverId.charCodeAt(i)) | 0;
  }
  return {
    lat:
      Math.round(
        (DEFAULT_CITY_CENTER.lat + ((hash % 7) - 3) * 0.0014) * 100000
      ) / 100000,
    lng:
      Math.round(
        (DEFAULT_CITY_CENTER.lng + (((hash >> 3) % 7) - 3) * 0.0014) * 100000
      ) / 100000,
  };
}

function acquireQuickCoordinates(
  driverId: string,
  currentLat: number | null,
  currentLng: number | null,
  latestLivePos: LivePosition | null
): Promise<{ lat: number; lng: number; simulated: boolean }> {
  if (latestLivePos && !latestLivePos.simulated) {
    return Promise.resolve({
      lat: latestLivePos.lat,
      lng: latestLivePos.lng,
      simulated: false,
    });
  }

  return new Promise((resolve) => {
    const fallback = getQuickFallbackPosition(driverId, currentLat, currentLng);
    if (
      typeof window === 'undefined' ||
      typeof navigator === 'undefined' ||
      !navigator.geolocation
    ) {
      resolve({ ...fallback, simulated: true });
      return;
    }

    let settled = false;
    const safetyTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ ...fallback, simulated: true });
    }, 3000);

    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(safetyTimer);
          resolve({
            lat: Math.round(pos.coords.latitude * 100000) / 100000,
            lng: Math.round(pos.coords.longitude * 100000) / 100000,
            simulated: false,
          });
        },
        () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(safetyTimer);
          resolve({ ...fallback, simulated: true });
        },
        { enableHighAccuracy: true, timeout: 2600, maximumAge: 10_000 }
      );
    } catch {
      if (!settled) {
        settled = true;
        window.clearTimeout(safetyTimer);
        resolve({ ...fallback, simulated: true });
      }
    }
  });
}

export default function DriverHomePage() {
  const { driver, setDriverSnapshot, refreshSession } = useDriverSession();

  const [activeTab, setActiveTab] = useState<DriverTab>('orders');
  const [orders, setOrders] = useState<Order[]>([]);
  const [activeOffer, setActiveOffer] = useState<{
    offer: OrderOffer;
    order: Order;
  } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [togglingOnline, setTogglingOnline] = useState<boolean>(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [statusUpdating, setStatusUpdating] = useState<boolean>(false);
  const [gpsMode, setGpsMode] = useState<GpsSourceMode>('checking');
  const [livePosition, setLivePosition] = useState<LivePosition | null>(null);
  const [appPerms, setAppPerms] = useState<AppPermissionStatus | null>(null);
  const [requestingPerms, setRequestingPerms] = useState<boolean>(false);

  const [collisionAlert, setCollisionAlert] = useState<string | null>(null);
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);

  const alertedOrdersByDriverRef = useRef<Map<string, Set<string>>>(new Map());
  const alertedOffersByDriverRef = useRef<Map<string, Set<string>>>(new Map());
  const seededDriverBaselineRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<number | null>(null);
  const latestLivePosRef = useRef<LivePosition | null>(null);
  const lastRemotePushRef = useRef<{
    lat: number;
    lng: number;
    atMs: number;
  } | null>(null);

  const driverRef = useRef(driver);
  useEffect(() => {
    driverRef.current = driver;
  }, [driver]);

  const showToast = useCallback((message: string) => {
    setFeedbackToast(message);
    if (typeof window !== 'undefined') {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setFeedbackToast(null);
      }, 4500);
    }
  }, []);

  const syncSoundConfig = useCallback(() => {
    void getAlertSoundConfig()
      .then((cfg) => {
        setActiveAlertSoundConfig(cfg);
      })
      .catch(() => {
        // Usar sonido por defecto si falla carga
      });
  }, []);

  const syncDriverOrdersAndOffers = useCallback(async (driverId: string) => {
    const [ordersList, currentOffer] = await Promise.all([
      getOrders(),
      getActiveOfferForDriver(driverId),
    ]);

    setOrders(ordersList);
    setActiveOffer(currentOffer);

    const currentDriver = driverRef.current;
    if (!currentDriver || currentDriver.id !== driverId) {
      return;
    }

    let seenOrders = alertedOrdersByDriverRef.current.get(driverId);
    if (!seenOrders) {
      seenOrders = new Set<string>();
      alertedOrdersByDriverRef.current.set(driverId, seenOrders);
    }

    let seenOffers = alertedOffersByDriverRef.current.get(driverId);
    if (!seenOffers) {
      seenOffers = new Set<string>();
      alertedOffersByDriverRef.current.set(driverId, seenOffers);
    }

    const freePending = ordersList.filter(
      (o) => o.status === 'pending' && o.dispatch_mode === 'first_come'
    );

    const hasActiveService = ordersList.some(
      (o) =>
        o.driver_id === driverId &&
        (o.status === 'accepted' || o.status === 'picked_up')
    );

    const isInitialSeed = !seededDriverBaselineRef.current.has(driverId);
    if (isInitialSeed) {
      seededDriverBaselineRef.current.add(driverId);
      const recentThresholdMs = Date.now() - 8_000;
      let shouldRingInitial = false;

      for (const ord of freePending) {
        seenOrders.add(ord.id);
        if (new Date(ord.created_at).getTime() >= recentThresholdMs) {
          shouldRingInitial = true;
        }
      }

      if (currentOffer) {
        seenOffers.add(currentOffer.offer.id);
        shouldRingInitial = true;
      }

      if (
        shouldRingInitial &&
        currentDriver.is_online &&
        currentDriver.is_active !== false &&
        !hasActiveService
      ) {
        void playNewOrderAlert();
      }
      return;
    }

    let newestFreeOrder: Order | null = null;
    let hasNewOffer = false;

    if (currentOffer && !seenOffers.has(currentOffer.offer.id)) {
      seenOffers.add(currentOffer.offer.id);
      hasNewOffer = true;
    }

    for (const ord of freePending) {
      if (!seenOrders.has(ord.id)) {
        seenOrders.add(ord.id);
        if (!newestFreeOrder) {
          newestFreeOrder = ord;
        }
      }
    }

    const hasBrandNewAlert = hasNewOffer || Boolean(newestFreeOrder);

    if (
      hasBrandNewAlert &&
      currentDriver.is_online &&
      currentDriver.is_active !== false &&
      !hasActiveService
    ) {
      void playNewOrderAlert();

      if (hasNewOffer && currentOffer) {
        void notifyNewOrderOnDevice(
          `¡Oferta cercana ${currentOffer.order.order_code}!`,
          `${formatCOP(currentOffer.order.delivery_fee)} · Recoge en ${currentOffer.order.pickup_address}`
        );
      } else if (newestFreeOrder) {
        void notifyNewOrderOnDevice(
          `¡Nuevo domicilio ${newestFreeOrder.order_code}!`,
          `${formatCOP(newestFreeOrder.delivery_fee)} · ${newestFreeOrder.pickup_address}`
        );
      }
    }
  }, []);

  // Revisión inicial de permisos nativos si corre dentro de APK Android
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    let active = true;
    void getCurrentAppPermissions().then((perms) => {
      if (active) setAppPerms(perms);
    });
    return () => {
      active = false;
    };
  }, []);

  // Suscripción en tiempo real + sonido configurado + ofertas cercanas
  useEffect(() => {
    if (!driver?.id) return;
    const activeDriverId = driver.id;
    let active = true;

    syncSoundConfig();

    void tickNearestOffers().then(() => {
      if (active) {
        void syncDriverOrdersAndOffers(activeDriverId);
      }
    });

    const unsubscribe = subscribeRealtime(() => {
      if (!active) return;
      syncSoundConfig();
      void syncDriverOrdersAndOffers(activeDriverId);
    });

    const tickInterval = window.setInterval(() => {
      if (!active) return;
      void tickNearestOffers().then(() => {
        if (active) {
          void syncDriverOrdersAndOffers(activeDriverId);
        }
      });
    }, 1000);

    const clockInterval = window.setInterval(() => {
      if (!active) return;
      setNowMs(Date.now());
    }, 250);

    return () => {
      active = false;
      unsubscribe();
      window.clearInterval(tickInterval);
      window.clearInterval(clockInterval);
    };
  }, [driver?.id, syncDriverOrdersAndOffers, syncSoundConfig]);

  // Seguimiento GPS continuo estilo Rappi + WakeLock mientras el repartidor esté conectado
  useEffect(() => {
    if (!driver?.id || !driver.is_online || driver.is_active === false) {
      return;
    }

    const activeDriverId = driver.id;
    let active = true;
    let stopWatch: (() => void) | null = null;
    let releaseWakeLock: (() => void) | null = null;

    void startLiveLocationWatch({
      driverId: activeDriverId,
      fallbackLat: driverRef.current?.last_lat ?? null,
      fallbackLng: driverRef.current?.last_lng ?? null,
      onPosition: (pos) => {
        if (!active) return;
        latestLivePosRef.current = pos;
        setLivePosition(pos);
        setGpsMode(pos.simulated ? 'simulated' : 'real');

        const prev = lastRemotePushRef.current;
        const elapsed = prev ? pos.timestampMs - prev.atMs : Infinity;
        const movedKm = prev
          ? haversineDistanceKm(prev.lat, prev.lng, pos.lat, pos.lng)
          : Infinity;
        const shouldPush =
          !prev ||
          (elapsed >= 6_000 && movedKm >= 0.012) ||
          elapsed >= 30_000;

        if (shouldPush) {
          lastRemotePushRef.current = {
            lat: pos.lat,
            lng: pos.lng,
            atMs: pos.timestampMs,
          };
          void updateDriverLocation(activeDriverId, pos.lat, pos.lng)
            .then((updated) => {
              if (active) setDriverSnapshot(updated);
            })
            .catch(() => {
              // Ignorar fallos transitorios de red
            });
        }
      },
    }).then((cleanup) => {
      if (active) {
        stopWatch = cleanup;
      } else {
        cleanup();
      }
    });

    void acquireScreenWakeLock().then((cleanup) => {
      if (active) {
        releaseWakeLock = cleanup;
      } else {
        cleanup();
      }
    });

    return () => {
      active = false;
      stopWatch?.();
      releaseWakeLock?.();
    };
  }, [driver?.id, driver?.is_online, driver?.is_active, setDriverSnapshot]);

  if (!driver) {
    return null;
  }

  const isSuspended = driver.is_active === false;

  const activeOrder =
    orders.find(
      (order) =>
        order.driver_id === driver.id &&
        (order.status === 'accepted' || order.status === 'picked_up')
    ) ?? null;

  const freePendingOrders = orders.filter(
    (order) =>
      order.status === 'pending' && order.dispatch_mode === 'first_come'
  );

  const todayKey = getTodayColombiaDateKey();
  const dailySummary = computeDailyFinances(todayKey, [driver], orders)[0];

  const handleRequestNativePermissions = async () => {
    setRequestingPerms(true);
    try {
      const status = await checkAndRequestAppPermissions();
      setAppPerms(status);
      if (status.location === 'granted') {
        showToast('Permisos de ubicación y alertas habilitados.');
      } else {
        showToast(
          'Revisa los permisos de ubicación en los Ajustes de Android si fueron denegados.'
        );
      }
    } finally {
      setRequestingPerms(false);
    }
  };

  const handleToggleConnection = async () => {
    if (togglingOnline) return;
    if (isSuspended) {
      setCollisionAlert(
        'Tu cuenta está suspendida por la central. Comunícate para habilitar tu servicio.'
      );
      return;
    }
    setTogglingOnline(true);
    setCollisionAlert(null);

    try {
      await unlockAudioContext();
      const targetOnline = !driver.is_online;

      if (targetOnline) {
        try {
          const perms = await checkAndRequestAppPermissions();
          if (isNativeAndroidApp()) {
            setAppPerms(perms);
          }
        } catch {
          // Continuar incluso si el navegador bloquea solicitud automática
        }

        void playConnectionTone(true);
        const coords = await acquireQuickCoordinates(
          driver.id,
          driver.last_lat,
          driver.last_lng,
          latestLivePosRef.current
        );
        setGpsMode(coords.simulated ? 'simulated' : 'real');
        lastRemotePushRef.current = {
          lat: coords.lat,
          lng: coords.lng,
          atMs: Date.now(),
        };
        setLivePosition({
          lat: coords.lat,
          lng: coords.lng,
          heading: null,
          accuracy: null,
          simulated: coords.simulated,
          timestampMs: Date.now(),
        });

        const updated = await setDriverOnline(driver.id, true, {
          lat: coords.lat,
          lng: coords.lng,
        });
        setDriverSnapshot(updated);
        await tickNearestOffers();
        await syncDriverOrdersAndOffers(driver.id);
        showToast(
          coords.simulated
            ? 'Conectado con mapa en vivo (GPS simulado activo).'
            : 'Conectado con mapa y seguimiento GPS en vivo.'
        );
      } else {
        void playConnectionTone(false);
        const updated = await setDriverOnline(driver.id, false);
        setDriverSnapshot(updated);
        showToast('Te desconectaste. No recibirás ofertas nuevas.');
      }
    } catch (err) {
      setCollisionAlert(
        err instanceof Error
          ? err.message
          : 'No fue posible cambiar tu estado de conexión.'
      );
    } finally {
      setTogglingOnline(false);
    }
  };

  const handleManualGpsRefresh = async () => {
    const coords = await acquireQuickCoordinates(
      driver.id,
      driver.last_lat,
      driver.last_lng,
      null
    );
    setGpsMode(coords.simulated ? 'simulated' : 'real');
    const pos: LivePosition = {
      lat: coords.lat,
      lng: coords.lng,
      heading: null,
      accuracy: null,
      simulated: coords.simulated,
      timestampMs: Date.now(),
    };
    latestLivePosRef.current = pos;
    setLivePosition(pos);
    lastRemotePushRef.current = {
      lat: coords.lat,
      lng: coords.lng,
      atMs: Date.now(),
    };
    try {
      const updated = await updateDriverLocation(
        driver.id,
        coords.lat,
        coords.lng
      );
      setDriverSnapshot(updated);
      showToast(
        coords.simulated
          ? 'Ubicación actualizada (GPS simulado activo).'
          : 'Ubicación GPS actualizada.'
      );
    } catch {
      // Ignorar
    }
  };

  const handleAcceptOrder = async (orderId: string) => {
    if (busyOrderId) return;
    setBusyOrderId(orderId);
    setCollisionAlert(null);

    try {
      await unlockAudioContext();
      const result = await acceptOrder(orderId, driver.id);
      if (!result.success) {
        setCollisionAlert(
          result.message || 'Este pedido ya fue tomado por otro repartidor'
        );
        await syncDriverOrdersAndOffers(driver.id);
        return;
      }

      void playStepSuccessTone();
      setActiveTab('orders');
      await Promise.all([
        syncDriverOrdersAndOffers(driver.id),
        refreshSession(),
      ]);
      showToast('¡Pedido asignado! Dirígete al punto de recogida.');
    } catch (err) {
      setCollisionAlert(
        err instanceof Error
          ? err.message
          : 'Este pedido ya fue tomado por otro repartidor'
      );
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleRejectOffer = async (offerId: string) => {
    if (busyOrderId) return;
    setBusyOrderId(offerId);
    try {
      await rejectOrderOffer(offerId, driver.id);
      await syncDriverOrdersAndOffers(driver.id);
      showToast('Oferta rechazada. Se pasó al siguiente repartidor cercano.');
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleMarkPickedUp = async (orderId: string) => {
    if (statusUpdating) return;
    setStatusUpdating(true);
    setCollisionAlert(null);
    try {
      await updateOrderStatus(orderId, 'picked_up');
      void playStepSuccessTone();
      await syncDriverOrdersAndOffers(driver.id);
      showToast('¡Recogida confirmada! Ahora dirígete al punto de entrega.');
    } catch (err) {
      setCollisionAlert(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar el estado del pedido.'
      );
    } finally {
      setStatusUpdating(false);
    }
  };

  const handleMarkDelivered = async (orderId: string) => {
    if (statusUpdating) return;
    setStatusUpdating(true);
    setCollisionAlert(null);
    try {
      await updateOrderStatus(orderId, 'delivered');
      void playStepSuccessTone();
      await syncDriverOrdersAndOffers(driver.id);
      showToast(
        '¡Pedido entregado con éxito! Ya estás libre para nuevos pedidos.'
      );
    } catch (err) {
      setCollisionAlert(
        err instanceof Error
          ? err.message
          : 'No se pudo marcar el pedido como entregado.'
      );
    } finally {
      setStatusUpdating(false);
    }
  };

  const availableBadgeCount =
    freePendingOrders.length + (activeOffer ? 1 : 0);

  return (
    <div className="space-y-4">
      {/* AVISO DE PERMISOS NATIVOS (SOLO EN APK ANDROID) */}
      {appPerms &&
        (appPerms.location !== 'granted' ||
          appPerms.notifications !== 'granted') && (
          <section className="rounded-3xl border-2 border-amber-400 bg-amber-50 p-4 shadow-xs space-y-2.5">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-black uppercase tracking-wider text-amber-900">
                  Permisos necesarios en Android
                </p>
                <p className="mt-0.5 text-xs font-bold text-slate-800">
                  Autoriza la ubicación GPS continua y las notificaciones para
                  seguir tu ruta en el mapa y alertarte apenas llegue un pedido.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={requestingPerms}
              onClick={() => void handleRequestNativePermissions()}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 px-4 py-2 text-xs font-black text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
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

      {/* INTERRUPTOR PRINCIPAL DE CONEXIÓN O AVISO DE CUENTA SUSPENDIDA */}
      {isSuspended ? (
        <section
          role="alert"
          aria-label="Cuenta suspendida por la central"
          className="rounded-3xl border-2 border-red-600 bg-red-50 p-5 shadow-md space-y-2.5 text-red-950"
        >
          <div className="flex items-start gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-red-600 text-white">
              <ShieldOff className="h-6 w-6" />
            </span>
            <div>
              <p className="text-xs font-black uppercase tracking-wider text-red-700">
                Acceso restringido
              </p>
              <h2 className="text-lg font-black leading-tight text-red-950 sm:text-xl">
                CUENTA SUSPENDIDA POR LA CENTRAL
              </h2>
              <p className="mt-1 text-sm font-bold text-red-900">
                No puedes recibir ni aceptar nuevos domicilios hasta ponerte al
                día y que la central habilite nuevamente tu servicio.
              </p>
              <p className="mt-1.5 text-xs font-extrabold text-red-800">
                Puedes revisar tus entregas y comisión pendiente en la pestaña{' '}
                <strong>Mis Ganancias de Hoy</strong>.
              </p>
            </div>
          </div>
        </section>
      ) : (
        <section
          aria-label="Control de conexión y ubicación GPS"
          className="rounded-3xl border-2 border-slate-300 bg-white p-3.5 shadow-sm space-y-3"
        >
          <button
            type="button"
            role="switch"
            aria-checked={driver.is_online}
            disabled={togglingOnline}
            onClick={() => void handleToggleConnection()}
            className={`flex min-h-[76px] w-full items-center justify-between gap-3 rounded-2xl border-2 px-4 py-3.5 text-left shadow-md transition active:scale-[0.99] disabled:opacity-70 cursor-pointer ${
              driver.is_online
                ? 'border-emerald-800 bg-emerald-600 text-white hover:bg-emerald-700'
                : 'border-slate-900 bg-slate-200 text-slate-950 hover:bg-slate-300'
            }`}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
                  driver.is_online
                    ? 'bg-white text-emerald-700'
                    : 'bg-slate-900 text-white'
                }`}
              >
                <Power className="h-7 w-7 stroke-[2.5]" />
              </span>

              <div className="min-w-0">
                <p className="text-lg font-black leading-tight tracking-tight sm:text-xl">
                  {driver.is_online
                    ? activeOrder
                      ? 'CONECTADO (En servicio)'
                      : 'CONECTADO (Disponible)'
                    : 'DESCONECTADO'}
                </p>
                <p
                  className={`mt-0.5 text-xs font-extrabold ${
                    driver.is_online ? 'text-emerald-100' : 'text-slate-700'
                  }`}
                >
                  {togglingOnline
                    ? 'Actualizando estado...'
                    : driver.is_online
                      ? 'Toca para desconectarte al terminar turno'
                      : 'Toca aquí para conectarte y ver tu mapa en vivo'}
                </p>
              </div>
            </div>

            {/* Píldora visual del switch */}
            <span
              className={`relative inline-flex h-9 w-16 shrink-0 items-center rounded-full border-2 p-1 transition-colors ${
                driver.is_online
                  ? 'border-white/80 bg-emerald-900'
                  : 'border-slate-700 bg-slate-400'
              }`}
            >
              <span
                className={`inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform ${
                  driver.is_online ? 'translate-x-7' : 'translate-x-0'
                }`}
              />
            </span>
          </button>

          {/* Barra de Estado GPS continuo */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => void handleManualGpsRefresh()}
              title="Actualizar ubicación GPS ahora"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-extrabold text-slate-800 transition hover:bg-slate-100 cursor-pointer"
            >
              {driver.is_online ? (
                <>
                  <Radio className="h-3.5 w-3.5 text-emerald-600" />
                  <span>
                    {gpsMode === 'real'
                      ? 'GPS en vivo · Siguiendo'
                      : 'GPS simulado en vivo'}
                  </span>
                  {driver.last_location_at && (
                    <span className="text-slate-500">
                      · {formatColombiaTime(driver.last_location_at)}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <LocateFixed className="h-3.5 w-3.5 text-slate-500" />
                  <span>GPS en pausa</span>
                </>
              )}
            </button>
          </div>
        </section>
      )}

      {/* MAPA EN VIVO ESTILO RAPPI CUANDO EL REPARTIDOR ESTÁ CONECTADO */}
      {driver.is_online && !isSuspended && activeTab === 'orders' && (
        <DriverLiveMap
          driver={driver}
          livePosition={livePosition}
          activeOrder={activeOrder}
          pendingOrders={freePendingOrders}
          allOrders={orders}
        />
      )}

      {/* ALERTA DE COLISIÓN ATÓMICA ("Este pedido ya fue tomado por otro repartidor") */}
      {collisionAlert && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-2xl border-2 border-red-600 bg-red-50 p-4 text-red-950 shadow-md"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-6 w-6 shrink-0 text-red-600" />
            <div>
              <p className="text-xs font-black uppercase tracking-wider text-red-800">
                Aviso de Despacho
              </p>
              <p className="mt-0.5 text-base font-black leading-snug text-red-950">
                {collisionAlert}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCollisionAlert(null)}
            aria-label="Cerrar alerta"
            className="rounded-lg p-1 text-red-800 hover:bg-red-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}

      {/* Notificación positiva de acciones */}
      {feedbackToast && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-2xl border-2 border-emerald-600 bg-emerald-50 px-4 py-3 text-sm font-extrabold text-emerald-950 shadow-xs"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" />
            <span>{feedbackToast}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackToast(null)}
            aria-label="Cerrar mensaje"
            className="rounded-lg p-1 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* CONTENIDO SEGÚN PESTAÑA ACTIVA */}
      {activeTab === 'orders' ? (
        activeOrder ? (
          <ActiveOrderView
            order={activeOrder}
            actionLoading={statusUpdating}
            onMarkPickedUp={handleMarkPickedUp}
            onMarkDelivered={handleMarkDelivered}
          />
        ) : isSuspended ? (
          <div className="rounded-3xl border-2 border-dashed border-red-300 bg-white p-6 text-center space-y-2 shadow-xs">
            <p className="text-base font-black text-red-950">
              No hay pedidos visibles mientras tu cuenta esté pausada
            </p>
            <p className="text-xs font-bold text-slate-600">
              En cuanto la central vuelva a habilitar tu perfil, aquí verás los
              domicilios disponibles en tiempo real.
            </p>
          </div>
        ) : (
          <AvailableOrdersView
            driver={driver}
            activeOffer={activeOffer}
            freeOrders={freePendingOrders}
            nowMs={nowMs}
            busyOrderId={busyOrderId}
            togglingOnline={togglingOnline}
            onGoOnline={handleToggleConnection}
            onAcceptOrder={handleAcceptOrder}
            onRejectOffer={handleRejectOffer}
          />
        )
      ) : (
        <DriverEarningsView driver={driver} orders={orders} />
      )}

      {/* NAVEGACIÓN INFERIOR MÓVIL ("Pedidos" y "Mis Ganancias de Hoy") */}
      <nav
        aria-label="Navegación principal del repartidor"
        className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-slate-300 bg-white/98 shadow-[0_-4px_16px_rgba(15,23,42,0.08)] backdrop-blur-xs"
      >
        <div className="mx-auto grid max-w-lg grid-cols-2 gap-2 px-3 py-2">
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            aria-current={activeTab === 'orders' ? 'page' : undefined}
            className={`flex min-h-[60px] flex-col items-center justify-center rounded-2xl px-3 py-2 text-center transition cursor-pointer ${
              activeTab === 'orders'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <ClipboardList
                className={`h-5 w-5 ${
                  activeTab === 'orders' ? 'text-emerald-400' : 'text-slate-700'
                }`}
              />
              <span className="text-sm font-black">Pedidos</span>
              {activeOrder ? (
                <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-black uppercase text-slate-950">
                  Activo
                </span>
              ) : (
                !isSuspended &&
                driver.is_online &&
                availableBadgeCount > 0 && (
                  <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-black text-white">
                    {availableBadgeCount}
                  </span>
                )
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('earnings')}
            aria-current={activeTab === 'earnings' ? 'page' : undefined}
            className={`flex min-h-[60px] flex-col items-center justify-center rounded-2xl px-3 py-2 text-center transition cursor-pointer ${
              activeTab === 'earnings'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <Wallet
                className={`h-5 w-5 ${
                  activeTab === 'earnings'
                    ? 'text-emerald-400'
                    : 'text-emerald-700'
                }`}
              />
              <span className="text-sm font-black">Mis Ganancias de Hoy</span>
            </div>
            {dailySummary && dailySummary.driver_net_earnings > 0 && (
              <span
                className={`mt-0.5 text-[11px] font-extrabold ${
                  activeTab === 'earnings'
                    ? 'text-emerald-300'
                    : 'text-emerald-800'
                }`}
              >
                {formatCOP(dailySummary.driver_net_earnings)} neto
              </span>
            )}
          </button>
        </div>
      </nav>
    </div>
  );
}
