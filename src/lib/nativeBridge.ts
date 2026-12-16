'use client';

import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { LocalNotifications } from '@capacitor/local-notifications';
import { DEFAULT_CITY_CENTER } from '@/lib/geo';

export interface LivePosition {
  lat: number;
  lng: number;
  heading: number | null;
  accuracy: number | null;
  simulated: boolean;
  timestampMs: number;
}

export type PermissionValue = 'granted' | 'denied' | 'prompt';

export interface AppPermissionStatus {
  location: PermissionValue;
  notifications: PermissionValue;
}

const ORDERS_NOTIFICATION_CHANNEL_ID = 'nexa_orders_v1';
let notificationChannelReady = false;

export function isNativeAndroidApp(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (
      Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
    );
  } catch {
    return false;
  }
}

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isInstalledAppContext(): boolean {
  if (typeof window === 'undefined') return false;
  if (isCapacitorNative()) return true;

  try {
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches
    ) {
      return true;
    }

    const nav = window.navigator as Navigator & { standalone?: boolean };
    if (nav.standalone === true) {
      return true;
    }

    if (
      typeof document !== 'undefined' &&
      document.referrer.startsWith('android-app://')
    ) {
      return true;
    }
  } catch {
    // Ignorar si el navegador restringe matchMedia o referrer
  }

  return false;
}

function normalizePermissionState(raw?: string): PermissionValue {
  if (raw === 'granted') return 'granted';
  if (raw === 'denied') return 'denied';
  return 'prompt';
}

async function ensureAndroidNotificationChannel(): Promise<void> {
  if (!isCapacitorNative() || notificationChannelReady) return;
  try {
    await LocalNotifications.createChannel({
      id: ORDERS_NOTIFICATION_CHANNEL_ID,
      name: 'Alertas de Pedidos Mensajería Nexa',
      description: 'Notificaciones de nuevos domicilios y ofertas cercanas',
      importance: 5,
      visibility: 1,
      vibration: true,
    });
    notificationChannelReady = true;
  } catch {
    // Ignorar en entornos sin canales nativos
  }
}

export async function getCurrentAppPermissions(): Promise<AppPermissionStatus> {
  if (isCapacitorNative()) {
    try {
      const [loc, notif] = await Promise.all([
        Geolocation.checkPermissions(),
        LocalNotifications.checkPermissions(),
      ]);
      return {
        location: normalizePermissionState(loc.location),
        notifications: normalizePermissionState(notif.display),
      };
    } catch {
      return { location: 'prompt', notifications: 'prompt' };
    }
  }

  let notifState: PermissionValue = 'prompt';
  if (typeof window !== 'undefined' && 'Notification' in window) {
    notifState =
      Notification.permission === 'granted'
        ? 'granted'
        : Notification.permission === 'denied'
          ? 'denied'
          : 'prompt';
  }

  return {
    location:
      typeof navigator !== 'undefined' && 'geolocation' in navigator
        ? 'prompt'
        : 'denied',
    notifications: notifState,
  };
}

export async function checkAndRequestAppPermissions(): Promise<AppPermissionStatus> {
  if (isCapacitorNative()) {
    await ensureAndroidNotificationChannel();
    let locState: PermissionValue = 'prompt';
    let notifState: PermissionValue = 'prompt';

    try {
      const locReq = await Geolocation.requestPermissions({
        permissions: ['location'],
      });
      locState = normalizePermissionState(locReq.location);
    } catch {
      locState = 'prompt';
    }

    try {
      const notifReq = await LocalNotifications.requestPermissions();
      notifState = normalizePermissionState(notifReq.display);
    } catch {
      notifState = 'prompt';
    }

    return {
      location: locState,
      notifications: notifState,
    };
  }

  let notifState: PermissionValue = 'prompt';
  if (typeof window !== 'undefined' && 'Notification' in window) {
    try {
      const res = await Notification.requestPermission();
      notifState =
        res === 'granted' ? 'granted' : res === 'denied' ? 'denied' : 'prompt';
    } catch {
      notifState = 'prompt';
    }
  }

  return {
    location:
      typeof navigator !== 'undefined' && 'geolocation' in navigator
        ? 'granted'
        : 'denied',
    notifications: notifState,
  };
}

function buildSimulatedValleduparPosition(
  driverId: string,
  baseLat: number | null,
  baseLng: number | null,
  timestampMs: number
): LivePosition {
  let hash = 0;
  for (let i = 0; i < driverId.length; i += 1) {
    hash = (hash * 31 + driverId.charCodeAt(i)) | 0;
  }

  const anchorLat =
    baseLat !== null && Number.isFinite(baseLat)
      ? baseLat
      : DEFAULT_CITY_CENTER.lat + ((hash % 7) - 3) * 0.0014;
  const anchorLng =
    baseLng !== null && Number.isFinite(baseLng)
      ? baseLng
      : DEFAULT_CITY_CENTER.lng + (((hash >> 3) % 7) - 3) * 0.0014;

  const phase = (timestampMs / 24_000) % (Math.PI * 2);
  const lat =
    Math.round((anchorLat + Math.sin(phase) * 0.00022) * 100000) / 100000;
  const lng =
    Math.round((anchorLng + Math.cos(phase) * 0.00022) * 100000) / 100000;

  return {
    lat,
    lng,
    heading: Math.round(((phase * 180) / Math.PI + 360) % 360),
    accuracy: 25,
    simulated: true,
    timestampMs,
  };
}

/**
 * Inicia escucha continua de ubicación GPS (nativa en APK Android o watchPosition Web),
 * activando simulación realista en Valledupar únicamente si el dispositivo no tiene GPS o niega permiso.
 */
export async function startLiveLocationWatch(options: {
  driverId: string;
  fallbackLat: number | null;
  fallbackLng: number | null;
  onPosition: (pos: LivePosition) => void;
}): Promise<() => void> {
  const { driverId, fallbackLat, fallbackLng, onPosition } = options;
  let disposed = false;
  let receivedRealFix = false;
  let nativeWatchId: string | null = null;
  let browserWatchId: number | null = null;
  let simIntervalId: number | null = null;
  let bootFallbackTimerId: number | null = null;

  const startSimulatedFallback = () => {
    if (disposed || receivedRealFix || simIntervalId !== null) return;
    onPosition(
      buildSimulatedValleduparPosition(
        driverId,
        fallbackLat,
        fallbackLng,
        Date.now()
      )
    );
    if (typeof window !== 'undefined') {
      simIntervalId = window.setInterval(() => {
        if (disposed || receivedRealFix) return;
        onPosition(
          buildSimulatedValleduparPosition(
            driverId,
            fallbackLat,
            fallbackLng,
            Date.now()
          )
        );
      }, 8000);
    }
  };

  const stopSimulatedFallback = () => {
    if (simIntervalId !== null && typeof window !== 'undefined') {
      window.clearInterval(simIntervalId);
      simIntervalId = null;
    }
  };

  const emitRealFix = (coords: {
    latitude: number;
    longitude: number;
    heading?: number | null;
    accuracy?: number | null;
  }) => {
    if (disposed) return;
    receivedRealFix = true;
    stopSimulatedFallback();
    if (bootFallbackTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(bootFallbackTimerId);
      bootFallbackTimerId = null;
    }
    onPosition({
      lat: Math.round(coords.latitude * 100000) / 100000,
      lng: Math.round(coords.longitude * 100000) / 100000,
      heading:
        typeof coords.heading === 'number' && Number.isFinite(coords.heading)
          ? coords.heading
          : null,
      accuracy:
        typeof coords.accuracy === 'number' && Number.isFinite(coords.accuracy)
          ? Math.round(coords.accuracy)
          : null,
      simulated: false,
      timestampMs: Date.now(),
    });
  };

  if (typeof window !== 'undefined') {
    bootFallbackTimerId = window.setTimeout(() => {
      if (!disposed && !receivedRealFix) {
        startSimulatedFallback();
      }
    }, 4500);
  }

  if (isCapacitorNative()) {
    try {
      nativeWatchId = await Geolocation.watchPosition(
        {
          enableHighAccuracy: true,
          timeout: 10_000,
          maximumAge: 4_000,
        },
        (position, err) => {
          if (disposed) return;
          if (err || !position?.coords) {
            startSimulatedFallback();
            return;
          }
          emitRealFix(position.coords);
        }
      );
    } catch {
      startSimulatedFallback();
    }
  } else if (
    typeof navigator !== 'undefined' &&
    'geolocation' in navigator
  ) {
    try {
      browserWatchId = navigator.geolocation.watchPosition(
        (position) => {
          emitRealFix(position.coords);
        },
        () => {
          startSimulatedFallback();
        },
        {
          enableHighAccuracy: true,
          timeout: 8_000,
          maximumAge: 4_000,
        }
      );
    } catch {
      startSimulatedFallback();
    }
  } else {
    startSimulatedFallback();
  }

  return () => {
    disposed = true;
    stopSimulatedFallback();
    if (bootFallbackTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(bootFallbackTimerId);
      bootFallbackTimerId = null;
    }
    if (nativeWatchId !== null) {
      void Geolocation.clearWatch({ id: nativeWatchId });
      nativeWatchId = null;
    }
    if (
      browserWatchId !== null &&
      typeof navigator !== 'undefined' &&
      'geolocation' in navigator
    ) {
      navigator.geolocation.clearWatch(browserWatchId);
      browserWatchId = null;
    }
  };
}

export async function notifyNewOrderOnDevice(
  title: string,
  body: string
): Promise<void> {
  if (typeof window === 'undefined') return;

  if (isCapacitorNative()) {
    // En primer plano ya suena la alerta personalizada de la app; evitar superponer el timbre del sistema Android
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      !document.hidden
    ) {
      return;
    }
    try {
      await ensureAndroidNotificationChannel();
      await LocalNotifications.schedule({
        notifications: [
          {
            id: Math.max(1, Math.floor(Date.now() % 2_000_000_000)),
            title,
            body,
            channelId: ORDERS_NOTIFICATION_CHANNEL_ID,
            schedule: { at: new Date(Date.now() + 150) },
          },
        ],
      });
    } catch {
      // Ignorar si no hay permiso de notificaciones
    }
    return;
  }

  if (
    'Notification' in window &&
    Notification.permission === 'granted' &&
    document.hidden
  ) {
    try {
      new Notification(title, {
        body,
        icon: '/icon-192.png',
      });
    } catch {
      // Algunos navegadores móviles requieren ServiceWorkerRegistration para notificaciones
    }
  }
}

export async function notifyDriverDisconnectedOnDevice(
  title: string,
  body: string
): Promise<void> {
  if (typeof window === 'undefined') return;

  if (isCapacitorNative()) {
    try {
      await ensureAndroidNotificationChannel();
      await LocalNotifications.schedule({
        notifications: [
          {
            id: Math.max(1, Math.floor((Date.now() + 7) % 2_000_000_000)),
            title,
            body,
            channelId: ORDERS_NOTIFICATION_CHANNEL_ID,
            schedule: { at: new Date(Date.now() + 150) },
          },
        ],
      });
    } catch {
      // Ignorar si no hay permiso de notificaciones
    }
    return;
  }

  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, {
        body,
        icon: '/icon-192.png',
      });
    } catch {
      if (
        typeof navigator !== 'undefined' &&
        'serviceWorker' in navigator &&
        navigator.serviceWorker
      ) {
        void navigator.serviceWorker.ready
          .then((reg) =>
            reg.showNotification(title, {
              body,
              icon: '/icon-192.png',
            })
          )
          .catch(() => {
            // Ignorar si el navegador bloquea notificaciones en primer plano
          });
      }
    }
  }
}

export async function acquireScreenWakeLock(): Promise<() => void> {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const navWithWakeLock = navigator as Navigator & {
    wakeLock?: {
      request: (type: 'screen') => Promise<{ release: () => Promise<void> }>;
    };
  };

  if (!navWithWakeLock.wakeLock) {
    return () => {};
  }

  let disposed = false;
  let sentinel: { release: () => Promise<void> } | null = null;

  const requestLock = async () => {
    if (disposed || document.visibilityState !== 'visible') return;
    try {
      sentinel = await navWithWakeLock.wakeLock!.request('screen');
    } catch {
      // Algunos dispositivos o modo ahorro rechazan wakeLock silenciosamente
    }
  };

  const handleVisibility = () => {
    if (!disposed && document.visibilityState === 'visible') {
      void requestLock();
    }
  };

  await requestLock();
  document.addEventListener('visibilitychange', handleVisibility);

  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', handleVisibility);
    if (sentinel) {
      void sentinel.release().catch(() => {});
      sentinel = null;
    }
  };
}
