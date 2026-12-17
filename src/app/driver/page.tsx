'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertCircle,
  ArrowLeft,
  Bike,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  KeyRound,
  LocateFixed,
  Mail,
  MapPin,
  Menu,
  Phone,
  PowerOff,
  Radio,
  RefreshCw,
  ShieldCheck,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import type {
  DriverActivityRecord,
  DriverDisconnectReason,
  InactivityDisconnectConfig,
  Order,
  OrderOffer,
  Profile,
} from '@/types/database';
import {
  acceptOrder,
  computeDailyFinances,
  computeDriverIdleMs,
  DEFAULT_INACTIVITY_CONFIG,
  getActiveOfferForDriver,
  getAlertSoundConfig,
  getCachedAlertSoundConfig,
  getDriverActivityMap,
  getInactivityDisconnectConfig,
  getOrders,
  isDemoMode,
  rejectOrderOffer,
  reportDriverActivity,
  setDriverOnline,
  subscribeRealtime,
  tickNearestOffers,
  updateDriverLocation,
  updateOrderStatus,
} from '@/lib/dataService';
import { DEFAULT_CITY_CENTER, haversineDistanceKm } from '@/lib/geo';
import {
  evaluateDriverStepGate,
  formatDistanceMeters,
  GEOFENCE_RADIUS_METERS,
  type DriverGateBlockReason,
} from '@/lib/orderIntegrity';
import {
  formatRouteEta,
  type StreetRouteSummary,
} from '@/lib/streetRouting';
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
  notifyDriverDisconnectedOnDevice,
  notifyNewOrderOnDevice,
  startLiveLocationWatch,
  type AppPermissionStatus,
  type LivePosition,
} from '@/lib/nativeBridge';
import { useDriverSession } from '@/components/driver/DriverSessionContext';
import {
  playConnectionTone,
  playStepSuccessTone,
  setActiveAlertSoundConfig,
  startNewOrderAlertLoop,
  stopNewOrderAlertLoop,
  unlockAudioContext,
} from '@/components/driver/alertSound';
import { ActiveOrderView } from '@/components/driver/ActiveOrderView';
import { ChangePasswordModal } from '@/components/driver/ChangePasswordModal';
import { DriverEarningsView } from '@/components/driver/DriverEarningsView';
import { DriverOfflineHome } from '@/components/driver/DriverOfflineHome';
import {
  DriverSideDrawer,
  type DriverDrawerView,
} from '@/components/driver/DriverSideDrawer';
import type { DriverRouteStage } from '@/components/driver/DriverLiveMap';
import { IncomingOrderSheet } from '@/components/driver/IncomingOrderSheet';
import { SlideToConfirm } from '@/components/driver/SlideToConfirm';

const DriverLiveMap = dynamic(
  () => import('@/components/driver/DriverLiveMap'),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-slate-100 text-xs font-extrabold text-slate-600">
        Cargando mapa en vivo...
      </div>
    ),
  }
);

const MANUAL_OFFER_MS = 30_000;
const REJECT_COOLDOWN_MS = 180_000; // 3 minutos

type GpsSourceMode = 'checking' | 'real' | 'simulated';

interface PresentedPrompt {
  orderId: string;
  offerId: string | null;
  startedAtMs: number;
  expiresAtMs: number;
}

function getAutoAcceptStorageKey(driverId: string): string {
  return `nexa_driver_auto_accept_v1_${driverId}`;
}

function getCooldownsStorageKey(driverId: string): string {
  return `nexa_driver_order_cooldowns_v1_${driverId}`;
}

function readStoredAutoAccept(driverId: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(getAutoAcceptStorageKey(driverId)) === '1';
  } catch {
    return false;
  }
}

function writeStoredAutoAccept(driverId: string, enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getAutoAcceptStorageKey(driverId),
      enabled ? '1' : '0'
    );
  } catch {
    // Ignorar error de almacenamiento
  }
}

function readStoredCooldowns(driverId: string): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getCooldownsStorageKey(driverId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const now = Date.now();
    const cleaned: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > now) {
        cleaned[k] = v;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function writeStoredCooldowns(
  driverId: string,
  cooldowns: Record<string, number>
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getCooldownsStorageKey(driverId),
      JSON.stringify(cooldowns)
    );
  } catch {
    // Ignorar error de almacenamiento
  }
}

interface StoredDisconnectNotice {
  reason: DriverDisconnectReason;
  message: string;
  at: string;
}

function getOnlineSinceStorageKey(driverId: string): string {
  return `nexa_driver_online_since_v1_${driverId}`;
}

function getAckDisconnectStorageKey(driverId: string): string {
  return `nexa_driver_ack_disconnect_v1_${driverId}`;
}

function getDisconnectNoticeStorageKey(driverId: string): string {
  return `nexa_driver_disconnect_notice_v1_${driverId}`;
}

function readStoredOnlineSince(driverId: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(getOnlineSinceStorageKey(driverId));
    return val && val.trim().length > 0 ? val : null;
  } catch {
    return null;
  }
}

function writeStoredOnlineSince(driverId: string, iso: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const key = getOnlineSinceStorageKey(driverId);
    if (!iso) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, iso);
    }
  } catch {
    // Ignorar error de almacenamiento
  }
}

function readStoredAckDisconnect(driverId: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(
      getAckDisconnectStorageKey(driverId)
    );
    return val && val.trim().length > 0 ? val : null;
  } catch {
    return null;
  }
}

function writeStoredAckDisconnect(driverId: string, iso: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getAckDisconnectStorageKey(driverId), iso);
  } catch {
    // Ignorar error de almacenamiento
  }
}

function readStoredDisconnectNotice(
  driverId: string
): StoredDisconnectNotice | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(
      getDisconnectNoticeStorageKey(driverId)
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDisconnectNotice>;
    if (
      (parsed.reason === 'inactivity' || parsed.reason === 'manual_admin') &&
      typeof parsed.message === 'string' &&
      typeof parsed.at === 'string'
    ) {
      return {
        reason: parsed.reason,
        message: parsed.message,
        at: parsed.at,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredDisconnectNotice(
  driverId: string,
  notice: StoredDisconnectNotice | null
): void {
  if (typeof window === 'undefined') return;
  try {
    const key = getDisconnectNoticeStorageKey(driverId);
    if (!notice) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(notice));
    }
  } catch {
    // Ignorar error de almacenamiento
  }
}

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
  const { driver, setDriverSnapshot, refreshSession, logoutDriver } =
    useDriverSession();

  if (!driver) {
    return null;
  }

  return (
    <DriverHomeWorkspace
      key={driver.id}
      driver={driver}
      setDriverSnapshot={setDriverSnapshot}
      refreshSession={refreshSession}
      logoutDriver={logoutDriver}
    />
  );
}

interface DriverHomeWorkspaceProps {
  driver: Profile;
  setDriverSnapshot: (updated: Profile) => void;
  refreshSession: () => Promise<void>;
  logoutDriver: () => Promise<void>;
}

function DriverHomeWorkspace({
  driver,
  setDriverSnapshot,
  refreshSession,
  logoutDriver,
}: DriverHomeWorkspaceProps) {
  const [activeView, setActiveView] = useState<DriverDrawerView>('home');
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [showPasswordModal, setShowPasswordModal] = useState<boolean>(false);

  const [autoAccept, setAutoAccept] = useState<boolean>(() =>
    readStoredAutoAccept(driver.id)
  );
  const [orderCooldowns, setOrderCooldowns] = useState<Record<string, number>>(
    () => readStoredCooldowns(driver.id)
  );
  const [presentedPrompt, setPresentedPrompt] =
    useState<PresentedPrompt | null>(null);
  const [pendingStartOrderId, setPendingStartOrderId] = useState<string | null>(
    null
  );
  const [activeSheetCollapsed, setActiveSheetCollapsed] =
    useState<boolean>(false);
  const [showAutoAcceptInfo, setShowAutoAcceptInfo] = useState<boolean>(false);

  const [orders, setOrders] = useState<Order[]>([]);
  const [activeOffer, setActiveOffer] = useState<{
    offer: OrderOffer;
    order: Order;
  } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [togglingOnline, setTogglingOnline] = useState<boolean>(false);
  const [refreshingData, setRefreshingData] = useState<boolean>(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'accept' | 'reject' | null>(
    null
  );
  const [statusUpdating, setStatusUpdating] = useState<boolean>(false);
  const [gpsMode, setGpsMode] = useState<GpsSourceMode>('checking');
  const [livePosition, setLivePosition] = useState<LivePosition | null>(null);
  const [appPerms, setAppPerms] = useState<AppPermissionStatus | null>(null);
  const [requestingPerms, setRequestingPerms] = useState<boolean>(false);

  const [collisionAlert, setCollisionAlert] = useState<string | null>(null);
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);
  const [stepBlockedPopup, setStepBlockedPopup] = useState<{
    orderId: string;
    targetStatus: 'picked_up' | 'delivered';
    blockReason: DriverGateBlockReason | 'server_rejected';
    title: string;
    message: string;
    compactMessage: string;
  } | null>(null);
  const [refreshingPopupGps, setRefreshingPopupGps] = useState<boolean>(false);
  const [measuredSheetHeight, setMeasuredSheetHeight] = useState<number>(0);
  const [activeRouteSummary, setActiveRouteSummary] =
    useState<StreetRouteSummary | null>(null);

  const [inactivityConfig, setInactivityConfig] =
    useState<InactivityDisconnectConfig>(DEFAULT_INACTIVITY_CONFIG);
  const [myActivityRecord, setMyActivityRecord] =
    useState<DriverActivityRecord | null>(null);
  const [disconnectNotice, setDisconnectNotice] =
    useState<StoredDisconnectNotice | null>(() =>
      driver.is_online ? null : readStoredDisconnectNotice(driver.id)
    );

  const driverRef = useRef(driver);
  const autoAcceptRef = useRef(autoAccept);
  const orderCooldownsRef = useRef(orderCooldowns);
  const presentedPromptRef = useRef(presentedPrompt);
  const busyOrderIdRef = useRef(busyOrderId);
  const ordersRef = useRef<Order[]>(orders);
  const activeOfferRef = useRef(activeOffer);
  const inactivityConfigRef = useRef(inactivityConfig);
  const myActivityRecordRef = useRef(myActivityRecord);
  const ackDisconnectAtRef = useRef<string | null>(
    readStoredAckDisconnect(driver.id)
  );
  const inactivityCheckBusyRef = useRef<boolean>(false);
  const ensuringOnlineSinceRef = useRef<boolean>(false);

  const syncSeqRef = useRef<number>(0);
  const tickInFlightRef = useRef<boolean>(false);
  const bottomSheetRef = useRef<HTMLDivElement | null>(null);
  const autoAcceptAttemptedRef = useRef<Set<string>>(new Set());
  const alertedPromptKeysRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<number | null>(null);
  const latestLivePosRef = useRef<LivePosition | null>(null);
  const lastRemotePushRef = useRef<{
    lat: number;
    lng: number;
    atMs: number;
  } | null>(null);
  const swipeTouchStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    driverRef.current = driver;
  }, [driver]);
  useEffect(() => {
    autoAcceptRef.current = autoAccept;
  }, [autoAccept]);
  useEffect(() => {
    orderCooldownsRef.current = orderCooldowns;
  }, [orderCooldowns]);
  useEffect(() => {
    presentedPromptRef.current = presentedPrompt;
  }, [presentedPrompt]);
  useEffect(() => {
    busyOrderIdRef.current = busyOrderId;
  }, [busyOrderId]);
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);
  useEffect(() => {
    activeOfferRef.current = activeOffer;
  }, [activeOffer]);
  useEffect(() => {
    inactivityConfigRef.current = inactivityConfig;
  }, [inactivityConfig]);
  useEffect(() => {
    myActivityRecordRef.current = myActivityRecord;
  }, [myActivityRecord]);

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

  const updatePresentedPrompt = useCallback(
    (next: PresentedPrompt | null) => {
      presentedPromptRef.current = next;
      setPresentedPrompt(next);
    },
    []
  );

  const updateBusyOrderId = useCallback((next: string | null) => {
    busyOrderIdRef.current = next;
    setBusyOrderId(next);
  }, []);

  const recordOrderCooldown = useCallback(
    (orderId: string, expiresAtMs: number) => {
      const now = Date.now();
      const next: Record<string, number> = {};
      for (const [id, until] of Object.entries(orderCooldownsRef.current)) {
        if (until > now) next[id] = until;
      }
      next[orderId] = expiresAtMs;
      orderCooldownsRef.current = next;
      setOrderCooldowns(next);
      writeStoredCooldowns(driverRef.current.id, next);
    },
    []
  );

  const pruneExpiredCooldowns = useCallback((now: number) => {
    const prev = orderCooldownsRef.current;
    let changed = false;
    const next: Record<string, number> = {};
    for (const [id, until] of Object.entries(prev)) {
      if (until > now) {
        next[id] = until;
      } else {
        changed = true;
      }
    }
    if (changed) {
      orderCooldownsRef.current = next;
      setOrderCooldowns(next);
      writeStoredCooldowns(driverRef.current.id, next);
    }
    return next;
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

  const handleDismissDisconnectNotice = useCallback(() => {
    setDisconnectNotice(null);
    writeStoredDisconnectNotice(driverRef.current.id, null);
  }, []);

  const syncInactivityAndActivity = useCallback(() => {
    void Promise.all([
      getInactivityDisconnectConfig(),
      getDriverActivityMap(),
    ])
      .then(([cfg, activityMap]) => {
        inactivityConfigRef.current = cfg;
        setInactivityConfig(cfg);

        const currentDriver = driverRef.current;
        const driverId = currentDriver.id;
        const record = activityMap[driverId] ?? null;
        myActivityRecordRef.current = record;
        setMyActivityRecord(record);

        let detectedExternalDisconnect = false;
        if (record?.disconnected_at && record.disconnect_reason) {
          const disconnectedAtMs = Date.parse(record.disconnected_at);
          const ackMs = ackDisconnectAtRef.current
            ? Date.parse(ackDisconnectAtRef.current)
            : NaN;
          const remoteOnlineMs = record.online_since
            ? Date.parse(record.online_since)
            : NaN;
          const localOnlineStr = readStoredOnlineSince(driverId);
          const localOnlineMs = localOnlineStr
            ? Date.parse(localOnlineStr)
            : NaN;

          const unseenByAck =
            !Number.isFinite(ackMs) || disconnectedAtMs > ackMs;
          const newerThanRemoteOnline =
            !Number.isFinite(remoteOnlineMs) ||
            disconnectedAtMs > remoteOnlineMs;
          const newerThanLocalOnline =
            !Number.isFinite(localOnlineMs) || disconnectedAtMs > localOnlineMs;

          if (
            Number.isFinite(disconnectedAtMs) &&
            unseenByAck &&
            newerThanRemoteOnline &&
            newerThanLocalOnline
          ) {
            detectedExternalDisconnect = true;
            ackDisconnectAtRef.current = record.disconnected_at;
            writeStoredAckDisconnect(driverId, record.disconnected_at);
            writeStoredOnlineSince(driverId, null);

            const reason = record.disconnect_reason;
            const message =
              record.disconnect_message ||
              (reason === 'inactivity'
                ? 'Te desconectamos por llevar 2 horas sin agarrar ningún pedido. Activa el interruptor cuando vuelvas a estar disponible.'
                : 'La central desconectó tu turno temporalmente. Activa el interruptor cuando estés listo para recibir pedidos.');

            const notice: StoredDisconnectNotice = {
              reason,
              message,
              at: record.disconnected_at,
            };
            writeStoredDisconnectNotice(driverId, notice);
            setDisconnectNotice(notice);

            stopNewOrderAlertLoop();
            updatePresentedPrompt(null);
            setPendingStartOrderId(null);
            void playConnectionTone(false);
            void notifyDriverDisconnectedOnDevice(
              reason === 'inactivity'
                ? 'Desconectado por inactividad'
                : 'Desconectado por la central',
              message
            );

            if (currentDriver.is_online) {
              const offlineProfile = { ...currentDriver, is_online: false };
              driverRef.current = offlineProfile;
              setDriverSnapshot(offlineProfile);
              void refreshSession();
            }
          }
        }

        if (
          !detectedExternalDisconnect &&
          record?.online_since &&
          currentDriver.is_online
        ) {
          writeStoredOnlineSince(driverId, record.online_since);
        }

        if (
          !detectedExternalDisconnect &&
          currentDriver.is_online &&
          currentDriver.is_active !== false &&
          !record?.online_since &&
          !ensuringOnlineSinceRef.current
        ) {
          ensuringOnlineSinceRef.current = true;
          if (!readStoredOnlineSince(driverId)) {
            writeStoredOnlineSince(driverId, new Date().toISOString());
          }
          void reportDriverActivity('ensure_online_since', driverId)
            .then((nextMap) => {
              const nextRec = nextMap[driverId] ?? null;
              myActivityRecordRef.current = nextRec;
              setMyActivityRecord(nextRec);
              if (nextRec?.online_since) {
                writeStoredOnlineSince(driverId, nextRec.online_since);
              }
            })
            .finally(() => {
              ensuringOnlineSinceRef.current = false;
            });
        }
      })
      .catch(() => {
        // Ignorar errores transitorios al sincronizar actividad
      });
  }, [refreshSession, setDriverSnapshot, updatePresentedPrompt]);

  const triggerAutoAcceptOrder = useCallback(
    async (order: Order) => {
      const currentDriver = driverRef.current;
      if (busyOrderIdRef.current) return;

      updateBusyOrderId(order.id);
      setCollisionAlert(null);
      void unlockAudioContext();

      try {
        const result = await acceptOrder(order.id, currentDriver.id);
        const acceptSeq = ++syncSeqRef.current;
        if (!result.success) {
          setCollisionAlert(
            result.message || 'Este pedido ya fue tomado por otro repartidor'
          );
          const refreshed = await getOrders();
          if (acceptSeq === syncSeqRef.current) {
            ordersRef.current = refreshed;
            setOrders(refreshed);
          }
          return;
        }

        const nowIso = new Date().toISOString();
        const acceptedOrder: Order = result.order ?? {
          ...order,
          status: 'accepted',
          driver_id: currentDriver.id,
          accepted_at: order.accepted_at ?? nowIso,
        };
        const existsInList = ordersRef.current.some((o) => o.id === order.id);
        const nextOrders = existsInList
          ? ordersRef.current.map((o) => (o.id === order.id ? acceptedOrder : o))
          : [acceptedOrder, ...ordersRef.current];
        ordersRef.current = nextOrders;
        setOrders(nextOrders);

        if (activeOfferRef.current?.order.id === order.id) {
          activeOfferRef.current = null;
          setActiveOffer(null);
        }
        updatePresentedPrompt(null);

        void notifyNewOrderOnDevice(
          `¡Pedido autoaceptado ${order.order_code}!`,
          `${formatCOP(order.delivery_fee)} · Toca Comenzar para ir a recoger.`
        );
        setPendingStartOrderId(order.id);
        setActiveSheetCollapsed(false);
        setActiveView('home');

        const refreshSeq = ++syncSeqRef.current;
        const [ordersList, currentOffer] = await Promise.all([
          getOrders(),
          getActiveOfferForDriver(currentDriver.id),
          refreshSession(),
        ]);
        if (refreshSeq === syncSeqRef.current) {
          ordersRef.current = ordersList;
          activeOfferRef.current = currentOffer;
          setOrders(ordersList);
          setActiveOffer(currentOffer);
        }
      } catch (err) {
        setCollisionAlert(
          err instanceof Error
            ? err.message
            : 'Este pedido ya fue tomado por otro repartidor'
        );
      } finally {
        updateBusyOrderId(null);
      }
    },
    [refreshSession, updateBusyOrderId, updatePresentedPrompt]
  );

  const evaluateDispatchFlow = useCallback(
    (
      ordersList: Order[],
      currentOffer: { offer: OrderOffer; order: Order } | null,
      now: number
    ) => {
      const currentDriver = driverRef.current;
      if (
        !currentDriver.is_online ||
        currentDriver.is_active === false
      ) {
        if (presentedPromptRef.current) {
          updatePresentedPrompt(null);
        }
        return;
      }

      const activeSvc = ordersList.find(
        (o) =>
          o.driver_id === currentDriver.id &&
          (o.status === 'accepted' || o.status === 'picked_up')
      );

      if (activeSvc) {
        if (presentedPromptRef.current) {
          updatePresentedPrompt(null);
        }
        return;
      }

      if (busyOrderIdRef.current !== null) {
        return;
      }

      const cooldowns = pruneExpiredCooldowns(now);

      const validOffer =
        currentOffer &&
        currentOffer.order.status === 'pending' &&
        (cooldowns[currentOffer.order.id] ?? 0) <= now &&
        new Date(currentOffer.offer.expires_at).getTime() > now
          ? currentOffer
          : null;

      const eligibleFreeOrders = ordersList.filter(
        (o) =>
          o.status === 'pending' &&
          o.dispatch_mode === 'first_come' &&
          (cooldowns[o.id] ?? 0) <= now
      );

      // Rama 1: Autoaceptación ACTIVA
      if (autoAcceptRef.current) {
        if (presentedPromptRef.current) {
          updatePresentedPrompt(null);
        }

        const candidate = validOffer?.order ?? eligibleFreeOrders[0] ?? null;
        if (
          candidate &&
          !autoAcceptAttemptedRef.current.has(candidate.id) &&
          !busyOrderIdRef.current
        ) {
          autoAcceptAttemptedRef.current.add(candidate.id);
          void triggerAutoAcceptOrder(candidate);
        }
        return;
      }

      // Rama 2: Aceptación Manual con conteo de 30s y enfriamiento de 3 min
      const currentPrompt = presentedPromptRef.current;
      if (currentPrompt) {
        const matchedOrder = ordersList.find(
          (o) => o.id === currentPrompt.orderId
        );
        const stillValidOrder =
          Boolean(matchedOrder) && matchedOrder?.status === 'pending';
        const stillValidOffer =
          !currentPrompt.offerId ||
          (validOffer !== null && validOffer.offer.id === currentPrompt.offerId);

        if (!stillValidOrder) {
          updatePresentedPrompt(null);
          return;
        }

        if (now >= currentPrompt.expiresAtMs || !stillValidOffer) {
          recordOrderCooldown(currentPrompt.orderId, now + REJECT_COOLDOWN_MS);
          if (currentPrompt.offerId) {
            void rejectOrderOffer(currentPrompt.offerId, currentDriver.id);
          }
          updatePresentedPrompt(null);
          showToast(
            'Tiempo agotado (30s). El pedido volverá en 3 min si nadie lo toma.'
          );
          return;
        }
        return;
      }

      // Presentar el siguiente pedido disponible
      const nextOffer = validOffer;
      const nextFree = eligibleFreeOrders[0] ?? null;
      const candidateOrder = nextOffer?.order ?? nextFree;

      if (!candidateOrder) return;

      const offerExpiresAt = nextOffer
        ? Math.min(
            now + MANUAL_OFFER_MS,
            Math.max(
              now + 1000,
              new Date(nextOffer.offer.expires_at).getTime()
            )
          )
        : now + MANUAL_OFFER_MS;

      const nextPrompt: PresentedPrompt = {
        orderId: candidateOrder.id,
        offerId: nextOffer?.offer.id ?? null,
        startedAtMs: now,
        expiresAtMs: offerExpiresAt,
      };
      setNowMs(now);
      updatePresentedPrompt(nextPrompt);

      const alertKey = `${candidateOrder.id}:${Math.floor(now / REJECT_COOLDOWN_MS)}`;
      if (!alertedPromptKeysRef.current.has(alertKey)) {
        alertedPromptKeysRef.current.add(alertKey);
        void notifyNewOrderOnDevice(
          nextOffer
            ? `¡Oferta cercana ${candidateOrder.order_code}!`
            : `¡Nuevo domicilio ${candidateOrder.order_code}!`,
          `${formatCOP(candidateOrder.delivery_fee)} · Recoge en ${candidateOrder.pickup_address}`
        );
      }
    },
    [
      pruneExpiredCooldowns,
      recordOrderCooldown,
      showToast,
      triggerAutoAcceptOrder,
      updatePresentedPrompt,
    ]
  );

  const syncDriverOrdersAndOffers = useCallback(async () => {
    const reqSeq = ++syncSeqRef.current;
    const activeDriverId = driverRef.current.id;
    const [ordersList, currentOffer] = await Promise.all([
      getOrders(),
      getActiveOfferForDriver(activeDriverId),
    ]);

    if (reqSeq !== syncSeqRef.current) {
      return;
    }

    ordersRef.current = ordersList;
    activeOfferRef.current = currentOffer;
    setOrders(ordersList);
    setActiveOffer(currentOffer);

    evaluateDispatchFlow(ordersList, currentOffer, Date.now());
  }, [evaluateDispatchFlow]);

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

  // Limpiar temporizador de toast al desmontar
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Suscripción en tiempo real + sonido configurado + ofertas cercanas + reloj 250ms
  useEffect(() => {
    let active = true;

    const cachedSound = getCachedAlertSoundConfig();
    if (cachedSound) {
      setActiveAlertSoundConfig(cachedSound);
    }
    syncSoundConfig();
    syncInactivityAndActivity();

    void syncDriverOrdersAndOffers();
    void tickNearestOffers().then(() => {
      if (active) {
        void syncDriverOrdersAndOffers();
      }
    });

    const unsubscribe = subscribeRealtime(() => {
      if (!active) return;
      syncSoundConfig();
      syncInactivityAndActivity();
      void syncDriverOrdersAndOffers();
    });

    const tickInterval = window.setInterval(() => {
      if (!active || tickInFlightRef.current) return;
      tickInFlightRef.current = true;
      void tickNearestOffers()
        .then(() => {
          if (active) {
            return syncDriverOrdersAndOffers();
          }
          return undefined;
        })
        .finally(() => {
          tickInFlightRef.current = false;
        });
    }, 2500);

    const clockInterval = window.setInterval(() => {
      if (!active) return;
      const now = Date.now();
      if (presentedPromptRef.current !== null) {
        setNowMs(now);
      }
      evaluateDispatchFlow(ordersRef.current, activeOfferRef.current, now);
    }, 250);

    const soundInterval = window.setInterval(() => {
      if (!active) return;
      syncSoundConfig();
      syncInactivityAndActivity();
    }, 30_000);

    const handleVisibilityOrFocus = () => {
      if (!active) return;
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      syncSoundConfig();
      syncInactivityAndActivity();
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      active = false;
      unsubscribe();
      window.clearInterval(tickInterval);
      window.clearInterval(clockInterval);
      window.clearInterval(soundInterval);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [
    evaluateDispatchFlow,
    syncDriverOrdersAndOffers,
    syncInactivityAndActivity,
    syncSoundConfig,
  ]);

  const isSuspended = driver.is_active === false;

  const activeOrder = useMemo(
    () =>
      orders.find(
        (order) =>
          order.driver_id === driver.id &&
          (order.status === 'accepted' || order.status === 'picked_up')
      ) ?? null,
    [orders, driver.id]
  );

  const hasActiveOrder = Boolean(activeOrder);
  const shouldTrackLiveGps = !isSuspended && (driver.is_online || hasActiveOrder);

  // Seguimiento GPS continuo + WakeLock mientras el repartidor esté conectado o con pedido en curso
  useEffect(() => {
    if (!shouldTrackLiveGps) {
      return;
    }

    const activeDriverId = driver.id;
    let active = true;
    let stopWatch: (() => void) | null = null;
    let releaseWakeLock: (() => void) | null = null;

    void startLiveLocationWatch({
      driverId: activeDriverId,
      fallbackLat: driverRef.current.last_lat ?? null,
      fallbackLng: driverRef.current.last_lng ?? null,
      onPosition: (pos) => {
        if (!active) return;
        latestLivePosRef.current = pos;
        setLivePosition(pos);
        setGpsMode(pos.simulated ? 'simulated' : 'real');

        setStepBlockedPopup((prev) => {
          if (!prev) return null;
          const ord = ordersRef.current.find((o) => o.id === prev.orderId);
          if (!ord || (ord.status !== 'accepted' && ord.status !== 'picked_up')) {
            return null;
          }
          const expectedTarget =
            ord.status === 'accepted' ? 'picked_up' : 'delivered';
          if (prev.targetStatus !== expectedTarget) return null;
          const gate = evaluateDriverStepGate(ord, prev.targetStatus, {
            driverLat: pos.lat,
            driverLng: pos.lng,
            gpsSimulated: pos.simulated,
            nowMs: Date.now(),
            allowSimulatedGps: isDemoMode(),
          });
          return gate.allowed ? null : prev;
        });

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
  }, [driver.id, shouldTrackLiveGps, setDriverSnapshot]);

  // Desconexión automática tras 2 horas conectado sin agarrar pedidos
  useEffect(() => {
    if (!driver.is_online || driver.is_active === false) {
      return;
    }

    let active = true;

    const runInactivityCheck = () => {
      if (!active || inactivityCheckBusyRef.current) return;
      const cfg = inactivityConfigRef.current;
      if (!cfg.auto_enabled) return;

      const currentDriver = driverRef.current;
      if (!currentDriver.is_online || currentDriver.is_active === false) return;

      const onlineSince =
        myActivityRecordRef.current?.online_since ||
        readStoredOnlineSince(currentDriver.id);
      if (!onlineSince) {
        writeStoredOnlineSince(currentDriver.id, new Date().toISOString());
        return;
      }

      const idleMs = computeDriverIdleMs(
        currentDriver.id,
        {
          online_since: onlineSince,
          disconnected_at: null,
          disconnect_reason: null,
          disconnect_message: null,
        },
        ordersRef.current,
        Date.now()
      );

      if (idleMs === null || idleMs < cfg.timeout_minutes * 60_000) {
        return;
      }

      inactivityCheckBusyRef.current = true;
      void (async () => {
        try {
          const nowIso = new Date().toISOString();
          stopNewOrderAlertLoop();
          updatePresentedPrompt(null);
          setPendingStartOrderId(null);

          const nextMap = await reportDriverActivity(
            'disconnect_inactivity',
            currentDriver.id
          );
          const updated = await setDriverOnline(currentDriver.id, false);
          if (!active) return;

          driverRef.current = updated;
          setDriverSnapshot(updated);

          const rec = nextMap[currentDriver.id] ?? null;
          myActivityRecordRef.current = rec;
          setMyActivityRecord(rec);

          const at = rec?.disconnected_at || nowIso;
          const hoursLabel =
            cfg.timeout_minutes % 60 === 0
              ? `${cfg.timeout_minutes / 60} ${
                  cfg.timeout_minutes / 60 === 1 ? 'hora' : 'horas'
                }`
              : `${cfg.timeout_minutes} minutos`;
          const message =
            rec?.disconnect_message ||
            `Te desconectamos por llevar ${hoursLabel} sin agarrar ningún pedido. Activa el interruptor cuando vuelvas a estar disponible.`;

          ackDisconnectAtRef.current = at;
          writeStoredAckDisconnect(currentDriver.id, at);
          writeStoredOnlineSince(currentDriver.id, null);

          const notice: StoredDisconnectNotice = {
            reason: 'inactivity',
            message,
            at,
          };
          writeStoredDisconnectNotice(currentDriver.id, notice);
          setDisconnectNotice(notice);

          void playConnectionTone(false);
          void notifyDriverDisconnectedOnDevice(
            'Desconectado por inactividad',
            message
          );
        } catch {
          // Reintentar en el próximo intervalo si falla la red
        } finally {
          inactivityCheckBusyRef.current = false;
        }
      })();
    };

    const initialTimer = window.setTimeout(runInactivityCheck, 4_000);
    const intervalId = window.setInterval(runInactivityCheck, 15_000);

    return () => {
      active = false;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
    };
  }, [
    driver.id,
    driver.is_online,
    driver.is_active,
    setDriverSnapshot,
    updatePresentedPrompt,
  ]);

  const freePendingOrders = useMemo(
    () =>
      orders.filter(
        (order) =>
          order.status === 'pending' && order.dispatch_mode === 'first_come'
      ),
    [orders]
  );

  const visibleFreeOrders = useMemo(
    () => freePendingOrders.filter((order) => !(order.id in orderCooldowns)),
    [freePendingOrders, orderCooldowns]
  );

  const visiblePromptOrder = useMemo(
    () =>
      !activeOrder &&
      driver.is_online &&
      !isSuspended &&
      !autoAccept &&
      presentedPrompt
        ? orders.find(
            (o) => o.id === presentedPrompt.orderId && o.status === 'pending'
          ) ?? null
        : null,
    [
      activeOrder,
      driver.is_online,
      isSuspended,
      autoAccept,
      presentedPrompt,
      orders,
    ]
  );

  const showAutoAssignedSheet = Boolean(
    activeOrder && pendingStartOrderId === activeOrder.id
  );
  const showManualOfferSheet = Boolean(visiblePromptOrder && presentedPrompt);
  const focusOrder = activeOrder ?? visiblePromptOrder ?? null;

  const alertLoopKey =
    busyOrderId !== null
      ? null
      : showAutoAssignedSheet && activeOrder
        ? `auto:${activeOrder.id}`
        : showManualOfferSheet && visiblePromptOrder
          ? `manual:${visiblePromptOrder.id}`
          : null;

  useEffect(() => {
    if (!alertLoopKey) {
      stopNewOrderAlertLoop();
      return;
    }

    startNewOrderAlertLoop();
    return () => {
      stopNewOrderAlertLoop();
    };
  }, [alertLoopKey]);

  const coolingDownPendingCount =
    freePendingOrders.length - visibleFreeOrders.length;

  const todayKey = getTodayColombiaDateKey();
  const dailySummary = computeDailyFinances(todayKey, [driver], orders)[0];
  const commissionPct = Math.round(
    (Number.isFinite(driver.commission_rate) ? driver.commission_rate : 0.2) *
      100
  );

  const handleToggleAutoAccept = () => {
    const next = !autoAccept;
    autoAcceptRef.current = next;
    setAutoAccept(next);
    writeStoredAutoAccept(driver.id, next);

    if (next) {
      autoAcceptAttemptedRef.current.clear();
      updatePresentedPrompt(null);
      showToast(
        'Autoaceptación activada: los próximos pedidos se asignarán automáticamente.'
      );
      evaluateDispatchFlow(ordersRef.current, activeOfferRef.current, Date.now());
    } else {
      showToast(
        'Autoaceptación desactivada: tendrás 30s para Aceptar o Rechazar.'
      );
      evaluateDispatchFlow(ordersRef.current, activeOfferRef.current, Date.now());
    }
  };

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

  const handleManualRefresh = async () => {
    if (refreshingData) return;
    setRefreshingData(true);
    try {
      syncSoundConfig();
      syncInactivityAndActivity();
      await Promise.all([refreshSession(), syncDriverOrdersAndOffers()]);
      showToast('Estado y balance actualizados.');
    } finally {
      setRefreshingData(false);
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
        driverRef.current = updated;
        setDriverSnapshot(updated);

        const nowIso = new Date().toISOString();
        setDisconnectNotice(null);
        writeStoredDisconnectNotice(driver.id, null);
        writeStoredOnlineSince(driver.id, nowIso);
        ackDisconnectAtRef.current = nowIso;
        writeStoredAckDisconnect(driver.id, nowIso);
        void reportDriverActivity('online', driver.id).then((map) => {
          const rec = map[driver.id] ?? null;
          myActivityRecordRef.current = rec;
          setMyActivityRecord(rec);
        });

        await tickNearestOffers();
        await syncDriverOrdersAndOffers();
        const hasCurrentActiveOrder = ordersRef.current.some(
          (o) =>
            o.driver_id === driver.id &&
            (o.status === 'accepted' || o.status === 'picked_up')
        );
        showToast(
          hasCurrentActiveOrder
            ? 'Conectado de nuevo. Al entregar este pedido recibirás más domicilios.'
            : coords.simulated
              ? 'Conectado con mapa en vivo (GPS simulado).'
              : 'Conectado con seguimiento GPS en vivo.'
        );
      } else {
        void playConnectionTone(false);
        stopNewOrderAlertLoop();
        updatePresentedPrompt(null);
        setPendingStartOrderId(null);
        const updated = await setDriverOnline(driver.id, false);
        driverRef.current = updated;
        setDriverSnapshot(updated);

        writeStoredOnlineSince(driver.id, null);
        setDisconnectNotice(null);
        writeStoredDisconnectNotice(driver.id, null);
        void reportDriverActivity('offline_self', driver.id).then((map) => {
          const rec = map[driver.id] ?? null;
          myActivityRecordRef.current = rec;
          setMyActivityRecord(rec);
        });

        const hasCurrentActiveOrder = ordersRef.current.some(
          (o) =>
            o.driver_id === driver.id &&
            (o.status === 'accepted' || o.status === 'picked_up')
        );
        showToast(
          hasCurrentActiveOrder
            ? 'Apagado para nuevos pedidos. Completa tu domicilio en curso.'
            : 'Te desconectaste. No recibirás nuevos pedidos.'
        );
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
          ? 'Ubicación actualizada (GPS simulado).'
          : 'Ubicación GPS actualizada.'
      );
    } catch {
      // Ignorar
    }
  };

  const handleAcceptManualOffer = async (orderId: string) => {
    if (busyOrderIdRef.current) return;
    stopNewOrderAlertLoop();
    updateBusyOrderId(orderId);
    setBusyAction('accept');
    setCollisionAlert(null);
    void unlockAudioContext();

    try {
      const result = await acceptOrder(orderId, driver.id);
      syncSeqRef.current += 1;

      if (!result.success) {
        if (activeOfferRef.current?.order.id === orderId) {
          activeOfferRef.current = null;
          setActiveOffer(null);
        }
        recordOrderCooldown(orderId, Date.now() + 10_000);
        updatePresentedPrompt(null);
        setCollisionAlert(
          result.message || 'Este pedido ya fue tomado por otro repartidor'
        );
        await syncDriverOrdersAndOffers();
        return;
      }

      const existingTarget = ordersRef.current.find((o) => o.id === orderId);
      const nowIso = new Date().toISOString();
      const acceptedOrder: Order | null =
        result.order ??
        (existingTarget
          ? {
              ...existingTarget,
              status: 'accepted',
              driver_id: driver.id,
              accepted_at: existingTarget.accepted_at ?? nowIso,
            }
          : null);

      if (acceptedOrder) {
        const existsInList = ordersRef.current.some((o) => o.id === orderId);
        const nextOrders = existsInList
          ? ordersRef.current.map((o) => (o.id === orderId ? acceptedOrder : o))
          : [acceptedOrder, ...ordersRef.current];
        ordersRef.current = nextOrders;
        setOrders(nextOrders);
      }

      activeOfferRef.current = null;
      setActiveOffer(null);
      updatePresentedPrompt(null);
      setPendingStartOrderId(null);
      setActiveSheetCollapsed(false);
      setActiveView('home');
      void playStepSuccessTone();
      showToast('¡Pedido aceptado! Dirígete al punto de recogida.');
      void syncDriverOrdersAndOffers();
      void refreshSession();
    } catch (err) {
      setCollisionAlert(
        err instanceof Error
          ? err.message
          : 'Este pedido ya fue tomado por otro repartidor'
      );
    } finally {
      updateBusyOrderId(null);
      setBusyAction(null);
    }
  };

  const handleRejectManualOffer = async (
    orderId: string,
    offerId: string | null
  ) => {
    if (busyOrderIdRef.current) return;
    stopNewOrderAlertLoop();
    updateBusyOrderId(orderId);
    setBusyAction('reject');

    try {
      syncSeqRef.current += 1;
      const now = Date.now();
      recordOrderCooldown(orderId, now + REJECT_COOLDOWN_MS);
      if (activeOfferRef.current?.order.id === orderId) {
        activeOfferRef.current = null;
        setActiveOffer(null);
      }
      updatePresentedPrompt(null);

      if (offerId) {
        try {
          await rejectOrderOffer(offerId, driver.id);
        } catch {
          // El cooldown local de 3 minutos ya ocultó este pedido
        }
      }

      showToast('Pedido rechazado. No te volverá a salir por 3 minutos.');
    } finally {
      updateBusyOrderId(null);
      setBusyAction(null);
      void syncDriverOrdersAndOffers();
    }
  };

  const resolveFreshStepCoordinates = async (): Promise<{
    driverLat: number | null;
    driverLng: number | null;
    gpsAccuracy: number | null;
    gpsSimulated: boolean;
  }> => {
    const latest = latestLivePosRef.current;
    const isFreshReal =
      latest &&
      !latest.simulated &&
      Date.now() - latest.timestampMs <= 20_000;

    if (isFreshReal) {
      return {
        driverLat: latest.lat,
        driverLng: latest.lng,
        gpsAccuracy: latest.accuracy,
        gpsSimulated: false,
      };
    }

    const coords = await acquireQuickCoordinates(
      driver.id,
      driver.last_lat,
      driver.last_lng,
      null
    );

    if (!coords.simulated) {
      const freshPos: LivePosition = {
        lat: coords.lat,
        lng: coords.lng,
        heading: latest?.heading ?? null,
        accuracy: null,
        simulated: false,
        timestampMs: Date.now(),
      };
      latestLivePosRef.current = freshPos;
      setLivePosition(freshPos);
      setGpsMode('real');
    }

    return {
      driverLat: coords.lat,
      driverLng: coords.lng,
      gpsAccuracy: coords.simulated ? null : latest?.accuracy ?? null,
      gpsSimulated: coords.simulated,
    };
  };

  const buildBlockedPopup = (
    orderId: string,
    targetStatus: 'picked_up' | 'delivered',
    blockReason: DriverGateBlockReason | 'server_rejected',
    message: string,
    meta?: { distanceMeters?: number | null; remainingSeconds?: number }
  ) => {
    let title = 'Aún no puedes confirmar';
    let compactMessage = message;

    if (blockReason === 'out_of_geofence') {
      title =
        targetStatus === 'picked_up'
          ? 'Estás lejos del punto de recogida'
          : 'Estás lejos del punto de entrega';
      const dist = meta?.distanceMeters;
      compactMessage =
        typeof dist === 'number' && Number.isFinite(dist)
          ? `A ${formatDistanceMeters(dist)} · acércate a < ${GEOFENCE_RADIUS_METERS} m`
          : `Acércate a menos de ${GEOFENCE_RADIUS_METERS} m`;
    } else if (blockReason === 'gps_required' || blockReason === 'gps_checking') {
      title = 'Activa tu GPS real';
      compactMessage = 'Activa tu GPS para confirmar';
    } else if (blockReason === 'too_fast') {
      title = 'Espera unos segundos';
      const waitSec =
        typeof meta?.remainingSeconds === 'number' && meta.remainingSeconds > 0
          ? meta.remainingSeconds
          : 1;
      compactMessage = `Espera ${waitSec}s para confirmar`;
    }

    return {
      orderId,
      targetStatus,
      blockReason,
      title,
      message,
      compactMessage,
    };
  };

  const handleRefreshGpsFromPopup = async () => {
    if (!stepBlockedPopup || refreshingPopupGps) return;
    const popup = stepBlockedPopup;
    setRefreshingPopupGps(true);
    try {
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
      if (!coords.simulated) {
        void updateDriverLocation(driver.id, coords.lat, coords.lng)
          .then((updated) => {
            setDriverSnapshot(updated);
          })
          .catch(() => {
            // Ignorar
          });
      }

      const currentOrder = ordersRef.current.find(
        (o) => o.id === popup.orderId
      );
      if (currentOrder) {
        const gate = evaluateDriverStepGate(currentOrder, popup.targetStatus, {
          driverLat: coords.lat,
          driverLng: coords.lng,
          gpsSimulated: coords.simulated,
          nowMs: Date.now(),
          allowSimulatedGps: isDemoMode(),
        });
        if (gate.allowed) {
          setStepBlockedPopup(null);
          showToast(
            '¡Ubicación actualizada! Ya estás en zona, desliza para confirmar.'
          );
          return;
        }
        setStepBlockedPopup(
          buildBlockedPopup(
            popup.orderId,
            popup.targetStatus,
            gate.blockReason || 'server_rejected',
            gate.message,
            {
              distanceMeters: gate.distanceMeters,
              remainingSeconds: gate.remainingSeconds,
            }
          )
        );
      }
    } finally {
      setRefreshingPopupGps(false);
    }
  };

  const handleMarkPickedUp = async (orderId: string) => {
    if (statusUpdating) return;
    setStatusUpdating(true);
    setCollisionAlert(null);
    try {
      const gps = await resolveFreshStepCoordinates();
      const currentOrder = ordersRef.current.find((o) => o.id === orderId);
      if (currentOrder) {
        const gate = evaluateDriverStepGate(currentOrder, 'picked_up', {
          driverLat: gps.driverLat,
          driverLng: gps.driverLng,
          gpsSimulated: gps.gpsSimulated,
          nowMs: Date.now(),
          allowSimulatedGps: isDemoMode(),
        });
        if (!gate.allowed) {
          setStepBlockedPopup(
            buildBlockedPopup(
              orderId,
              'picked_up',
              gate.blockReason || 'server_rejected',
              gate.message,
              {
                distanceMeters: gate.distanceMeters,
                remainingSeconds: gate.remainingSeconds,
              }
            )
          );
          return;
        }
      }

      const updatedOrder = await updateOrderStatus(orderId, 'picked_up', gps);
      syncSeqRef.current += 1;
      const nextOrders = ordersRef.current.map((o) =>
        o.id === orderId ? updatedOrder : o
      );
      ordersRef.current = nextOrders;
      setOrders(nextOrders);
      setStepBlockedPopup(null);
      void playStepSuccessTone();
      showToast('¡Recogida confirmada! Ahora dirígete a entregar.');
      void syncDriverOrdersAndOffers();
    } catch (err) {
      const errMessage =
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar el estado del pedido.';
      setStepBlockedPopup(
        buildBlockedPopup(orderId, 'picked_up', 'server_rejected', errMessage)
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
      const gps = await resolveFreshStepCoordinates();
      const currentOrder = ordersRef.current.find((o) => o.id === orderId);
      if (currentOrder) {
        const gate = evaluateDriverStepGate(currentOrder, 'delivered', {
          driverLat: gps.driverLat,
          driverLng: gps.driverLng,
          gpsSimulated: gps.gpsSimulated,
          nowMs: Date.now(),
          allowSimulatedGps: isDemoMode(),
        });
        if (!gate.allowed) {
          setStepBlockedPopup(
            buildBlockedPopup(
              orderId,
              'delivered',
              gate.blockReason || 'server_rejected',
              gate.message,
              {
                distanceMeters: gate.distanceMeters,
                remainingSeconds: gate.remainingSeconds,
              }
            )
          );
          return;
        }
      }

      const updatedOrder = await updateOrderStatus(orderId, 'delivered', gps);
      syncSeqRef.current += 1;
      const nextOrders = ordersRef.current.map((o) =>
        o.id === orderId ? updatedOrder : o
      );
      ordersRef.current = nextOrders;
      setOrders(nextOrders);
      setPendingStartOrderId(null);
      setActiveSheetCollapsed(false);
      setStepBlockedPopup(null);
      void playStepSuccessTone();
      showToast(
        driverRef.current.is_online
          ? '¡Pedido entregado! Ya estás libre para nuevos domicilios.'
          : '¡Pedido entregado! Quedaste desconectado y no recibirás más pedidos.'
      );
      void syncDriverOrdersAndOffers();
    } catch (err) {
      const errMessage =
        err instanceof Error
          ? err.message
          : 'No se pudo marcar el pedido como entregado.';
      setStepBlockedPopup(
        buildBlockedPopup(orderId, 'delivered', 'server_rejected', errMessage)
      );
    } finally {
      setStatusUpdating(false);
    }
  };

  const isOnlineMapHome =
    activeView === 'home' && !isSuspended && (driver.is_online || hasActiveOrder);

  const handleContainerTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    swipeTouchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleContainerTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = swipeTouchStartRef.current;
    swipeTouchStartRef.current = null;
    if (!start || drawerOpen) return;
    const touch = e.changedTouches[0];
    if (!touch) return;

    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const isOnlineMap = isOnlineMapHome;

    if (dx > 55 && Math.abs(dy) < 50) {
      if (!isOnlineMap || start.x <= 52) {
        setDrawerOpen(true);
      }
    }
  };

  const handleEdgeSwipeStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    swipeTouchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleEdgeSwipeEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = swipeTouchStartRef.current;
    swipeTouchStartRef.current = null;
    if (!start || drawerOpen) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (dx > 40 && Math.abs(dy) < 55) {
      setDrawerOpen(true);
    }
  };

  const currentDriverLat =
    livePosition?.lat ??
    (typeof driver.last_lat === 'number' ? driver.last_lat : null);
  const currentDriverLng =
    livePosition?.lng ??
    (typeof driver.last_lng === 'number' ? driver.last_lng : null);

  const promptRemainingSeconds = presentedPrompt
    ? Math.max(0, Math.ceil((presentedPrompt.expiresAtMs - nowMs) / 1000))
    : 30;
  const promptTotalSeconds = presentedPrompt
    ? Math.max(
        1,
        Math.round(
          (presentedPrompt.expiresAtMs - presentedPrompt.startedAtMs) / 1000
        )
      )
    : 30;

  const fallbackBottomPaddingPx =
    showAutoAssignedSheet || showManualOfferSheet
      ? 345
      : activeOrder && !activeSheetCollapsed
        ? 420
        : 125;

  const driverRouteStage: DriverRouteStage =
    showAutoAssignedSheet || showManualOfferSheet
      ? 'preview'
      : activeOrder?.status === 'picked_up'
        ? 'to_delivery'
        : activeOrder
          ? 'to_pickup'
          : 'preview';

  const mapBottomPaddingPx =
    measuredSheetHeight > 0
      ? measuredSheetHeight + 16
      : fallbackBottomPaddingPx;

  const visibleRouteSummary = focusOrder ? activeRouteSummary : null;

  const activeStepNotice =
    stepBlockedPopup &&
    activeOrder &&
    stepBlockedPopup.orderId === activeOrder.id &&
    stepBlockedPopup.targetStatus ===
      (activeOrder.status === 'accepted' ? 'picked_up' : 'delivered')
      ? stepBlockedPopup
      : null;

  useEffect(() => {
    if (!stepBlockedPopup || refreshingPopupGps) return;
    const timer = window.setTimeout(() => {
      setStepBlockedPopup(null);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [stepBlockedPopup, refreshingPopupGps]);

  useEffect(() => {
    if (!isOnlineMapHome) return;
    const el = bottomSheetRef.current;
    if (!el) return;

    const measure = () => {
      const nextH = Math.round(el.getBoundingClientRect().height);
      if (nextH > 0) {
        setMeasuredSheetHeight((prev) =>
          Math.abs(prev - nextH) >= 4 ? nextH : prev
        );
      }
    };

    const rafId = window.requestAnimationFrame(measure);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(el);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [isOnlineMapHome]);

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden"
      onTouchStart={handleContainerTouchStart}
      onTouchEnd={handleContainerTouchEnd}
    >
      {/* Contenido principal según vista */}
      {activeView === 'earnings' ? (
        <div className="flex h-full flex-col bg-[#F8FAFC]">
          <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-4">
            <button
              type="button"
              onClick={() => setActiveView('home')}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-black text-slate-900 hover:bg-slate-100 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Volver</span>
            </button>
            <h1 className="truncate text-base font-black text-slate-950">
              Mis Ganancias de Hoy
            </h1>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Abrir menú"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-900 hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
          </header>
          <div className="flex-1 overflow-y-auto px-4 py-4">
            <DriverEarningsView driver={driver} orders={orders} />
          </div>
        </div>
      ) : activeView === 'profile' ? (
        <div className="flex h-full flex-col bg-[#F8FAFC]">
          <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-4">
            <button
              type="button"
              onClick={() => setActiveView('home')}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-black text-slate-900 hover:bg-slate-100 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Volver</span>
            </button>
            <h1 className="truncate text-base font-black text-slate-950">
              Mi Perfil
            </h1>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Abrir menú"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-900 hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
          </header>

          <div className="flex-1 overflow-y-auto px-4 py-5 space-y-4">
            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
              <div className="flex items-center gap-3.5">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-slate-950 text-lg font-black text-emerald-400">
                  <Bike className="h-7 w-7" />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-lg font-black text-slate-950">
                    {driver.full_name}
                  </h2>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    {driver.vehicle_plate && (
                      <span className="rounded-md bg-amber-300 px-2 py-0.5 text-xs font-black text-slate-950">
                        {driver.vehicle_plate}
                      </span>
                    )}
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-black ${
                        isSuspended
                          ? 'bg-red-100 text-red-800'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {isSuspended ? 'Cuenta suspendida' : 'Cuenta habilitada'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-slate-50 px-3.5 text-sm">
                <div className="flex items-center justify-between py-2.5">
                  <span className="inline-flex items-center gap-2 font-bold text-slate-600">
                    <Phone className="h-4 w-4 text-slate-500" />
                    Teléfono
                  </span>
                  <span className="font-black text-slate-950">
                    {driver.phone || 'Sin registrar'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="inline-flex items-center gap-2 font-bold text-slate-600">
                    <Mail className="h-4 w-4 text-slate-500" />
                    Correo
                  </span>
                  <span className="truncate max-w-[190px] font-black text-slate-950">
                    {driver.email || '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="inline-flex items-center gap-2 font-bold text-slate-600">
                    <Wallet className="h-4 w-4 text-slate-500" />
                    Comisión central
                  </span>
                  <span className="font-black text-slate-950">
                    {commissionPct}%
                  </span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="inline-flex items-center gap-2 font-bold text-slate-600">
                    <MapPin className="h-4 w-4 text-slate-500" />
                    Último GPS
                  </span>
                  <span className="font-black text-slate-950">
                    {driver.last_location_at
                      ? formatColombiaTime(driver.last_location_at)
                      : 'Sin señal aún'}
                  </span>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setShowPasswordModal(true)}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 text-sm font-black text-white hover:bg-slate-800 cursor-pointer"
                >
                  <KeyRound className="h-4 w-4 text-emerald-400" />
                  <span>Cambiar contraseña</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveView('earnings')}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-4 text-sm font-black text-slate-900 hover:bg-slate-50 cursor-pointer"
                >
                  <Wallet className="h-4 w-4 text-emerald-700" />
                  <span>Ver ganancias de hoy</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveView('home')}
                  className="flex min-h-[44px] w-full items-center justify-center rounded-2xl text-xs font-black text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Volver al inicio
                </button>
              </div>
            </section>
          </div>
        </div>
      ) : !isOnlineMapHome ? (
        /* VISTA DESCONECTADO / SUSPENDIDO */
        <DriverOfflineHome
          driver={driver}
          isSuspended={isSuspended}
          togglingOnline={togglingOnline}
          refreshing={refreshingData}
          dailySummary={dailySummary}
          autoAccept={autoAccept}
          appPerms={appPerms}
          requestingPerms={requestingPerms}
          disconnectNotice={disconnectNotice}
          onDismissDisconnectNotice={handleDismissDisconnectNotice}
          onOpenMenu={() => setDrawerOpen(true)}
          onRefresh={() => void handleManualRefresh()}
          onToggleConnection={() => void handleToggleConnection()}
          onToggleAutoAccept={handleToggleAutoAccept}
          onOpenEarnings={() => setActiveView('earnings')}
          onOpenChangePassword={() => setShowPasswordModal(true)}
          onRequestNativePermissions={() =>
            void handleRequestNativePermissions()
          }
        />
      ) : (
        /* VISTA CONECTADO EN PANTALLA COMPLETA SOBRE EL MAPA */
        <div className="relative h-full w-full overflow-hidden">
          {/* Mapa a pantalla completa */}
          <div className="absolute inset-0">
            <DriverLiveMap
              driver={driver}
              livePosition={livePosition}
              focusOrder={focusOrder}
              routeStage={driverRouteStage}
              pendingOrders={driver.is_online ? visibleFreeOrders : []}
              allOrders={orders}
              bottomPaddingPx={mapBottomPaddingPx}
              controlsBottomPx={148}
              hideControls={
                showAutoAssignedSheet ||
                showManualOfferSheet ||
                Boolean(activeOrder && !activeSheetCollapsed)
              }
              onRouteSummaryChange={setActiveRouteSummary}
            />
          </div>

          {/* Franja táctil en borde izquierdo para deslizar hacia la derecha sin bloquear arrastre del mapa */}
          <div
            aria-hidden="true"
            className="absolute inset-y-0 left-0 z-20 w-7 touch-pan-y"
            onTouchStart={handleEdgeSwipeStart}
            onTouchEnd={handleEdgeSwipeEnd}
          />

          {/* Barra superior flotante */}
          <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Abrir menú"
              className="pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white/95 text-slate-950 shadow-lg backdrop-blur-xs transition active:scale-95 hover:bg-white cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="pointer-events-auto flex min-w-0 items-center gap-1.5 rounded-full border border-slate-800/80 bg-slate-950/90 px-3 py-1.5 text-xs font-black text-white shadow-lg backdrop-blur-xs">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  driver.is_online
                    ? 'bg-emerald-400 animate-pulse'
                    : 'bg-amber-400'
                }`}
              />
              <span className="truncate">
                {activeOrder
                  ? `En servicio ${activeOrder.order_code}${
                      visibleRouteSummary
                        ? ` · ${formatRouteEta(visibleRouteSummary.durationSeconds)}`
                        : ''
                    }`
                  : `Conectado${driver.vehicle_plate ? ` · ${driver.vehicle_plate}` : ''}`}
              </span>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={driver.is_online}
              aria-label={
                driver.is_online
                  ? 'Desconectarme para no recibir más pedidos'
                  : 'Conectarme para recibir nuevos pedidos'
              }
              disabled={togglingOnline}
              onClick={() => void handleToggleConnection()}
              className={`pointer-events-auto relative inline-flex h-10 w-[68px] shrink-0 items-center rounded-full border-2 p-1 shadow-lg transition active:scale-95 disabled:opacity-60 cursor-pointer ${
                driver.is_online
                  ? 'border-white bg-emerald-600 hover:bg-emerald-700'
                  : 'border-slate-800 bg-slate-200 hover:bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-7 w-7 transform rounded-full shadow-sm transition-transform ${
                  driver.is_online
                    ? 'translate-x-7 bg-white'
                    : 'translate-x-0 bg-slate-900'
                }`}
              />
            </button>
          </div>

          {/* Aviso de permisos nativos si faltan en APK estando online */}
          {appPerms &&
            (appPerms.location !== 'granted' ||
              appPerms.notifications !== 'granted') && (
              <div className="absolute inset-x-3 top-16 z-20 rounded-2xl border border-amber-400 bg-amber-50/95 p-3 shadow-md backdrop-blur-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-black text-amber-950">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-amber-700" />
                    <span>Activa permisos de GPS/Alertas en Android</span>
                  </div>
                  <button
                    type="button"
                    disabled={requestingPerms}
                    onClick={() => void handleRequestNativePermissions()}
                    className="shrink-0 rounded-xl bg-slate-900 px-2.5 py-1.5 text-[11px] font-black text-white cursor-pointer"
                  >
                    Autorizar
                  </button>
                </div>
              </div>
            )}

          {/* CAPA INFERIOR SOBRE EL MAPA */}
          <div ref={bottomSheetRef} className="absolute inset-x-0 bottom-0 z-20">
            {showAutoAssignedSheet && activeOrder ? (
              <IncomingOrderSheet
                mode="auto_assigned"
                order={activeOrder}
                driverLat={currentDriverLat}
                driverLng={currentDriverLng}
                routeSummary={visibleRouteSummary}
                onStart={() => {
                  stopNewOrderAlertLoop();
                  void playStepSuccessTone();
                  setPendingStartOrderId(null);
                }}
              />
            ) : activeOrder ? (
              <div className="overflow-hidden rounded-t-[28px] border-t border-slate-200 bg-white shadow-[0_-12px_36px_rgba(15,23,42,0.22)]">
                {!driver.is_online && (
                  <div
                    role="status"
                    className="flex items-center gap-1.5 border-b border-amber-300 bg-amber-50 px-4 py-2 text-[11px] font-extrabold text-amber-950"
                  >
                    <PowerOff className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                    <span className="truncate">
                      Apagado · Termina este pedido y no recibirás más domicilios
                    </span>
                  </div>
                )}
                {/* Barra para alternar entre ver ruta o detalles del pedido */}
                <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-black uppercase tracking-wider text-emerald-700">
                      Pedido {activeOrder.order_code} ·{' '}
                      {activeOrder.status === 'accepted'
                        ? 'Ir a Recoger'
                        : 'Ir a Entregar'}
                    </p>
                    <p className="truncate text-sm font-black text-slate-950">
                      {activeOrder.status === 'accepted'
                        ? activeOrder.pickup_address
                        : activeOrder.delivery_address}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveSheetCollapsed((prev) => !prev)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-3 py-1.5 text-xs font-black text-slate-900 hover:bg-slate-200 cursor-pointer"
                  >
                    {activeSheetCollapsed ? (
                      <>
                        <ChevronUp className="h-4 w-4" />
                        <span>Ver pedido</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-4 w-4" />
                        <span>Ver mapa</span>
                      </>
                    )}
                  </button>
                </div>

                {!activeSheetCollapsed && (
                  <>
                    <div className="max-h-[48dvh] overflow-y-auto px-4 pt-3 pb-2">
                      <ActiveOrderView
                        order={activeOrder}
                        driverLat={currentDriverLat}
                        driverLng={currentDriverLng}
                        routeSummary={visibleRouteSummary}
                      />
                    </div>
                    <div className="border-t border-slate-200 bg-white px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                      {activeStepNotice && (
                        <div
                          role="status"
                          className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {activeStepNotice.blockReason === 'too_fast' ? (
                              <Clock className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                            ) : (
                              <LocateFixed className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                            )}
                            <span className="font-bold leading-snug">
                              {activeStepNotice.compactMessage}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {activeStepNotice.blockReason !== 'too_fast' && (
                              <button
                                type="button"
                                disabled={refreshingPopupGps}
                                onClick={() => void handleRefreshGpsFromPopup()}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-extrabold text-slate-800 hover:bg-slate-100 disabled:opacity-60 cursor-pointer"
                              >
                                <RefreshCw
                                  className={`h-3 w-3 ${
                                    refreshingPopupGps ? 'animate-spin' : ''
                                  }`}
                                />
                                <span>GPS</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setStepBlockedPopup(null)}
                              aria-label="Cerrar aviso de ubicación"
                              className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                      <SlideToConfirm
                        key={`${activeOrder.id}-${activeOrder.status}`}
                        variant={
                          activeOrder.status === 'accepted'
                            ? 'pickup'
                            : 'delivery'
                        }
                        label={
                          activeOrder.status === 'accepted'
                            ? 'Desliza si ya recogiste'
                            : 'Desliza para entregar'
                        }
                        loadingLabel={
                          activeOrder.status === 'accepted'
                            ? 'Confirmando recogida...'
                            : 'Finalizando entrega...'
                        }
                        disabled={false}
                        loading={statusUpdating}
                        onConfirm={() =>
                          activeOrder.status === 'accepted'
                            ? handleMarkPickedUp(activeOrder.id)
                            : handleMarkDelivered(activeOrder.id)
                        }
                      />
                    </div>
                  </>
                )}
              </div>
            ) : showManualOfferSheet && visiblePromptOrder && presentedPrompt ? (
              <IncomingOrderSheet
                mode="manual_offer"
                order={visiblePromptOrder}
                driverLat={currentDriverLat}
                driverLng={currentDriverLng}
                routeSummary={visibleRouteSummary}
                isNearestOffer={Boolean(presentedPrompt.offerId)}
                remainingSeconds={promptRemainingSeconds}
                totalSeconds={promptTotalSeconds}
                busy={busyOrderId === visiblePromptOrder.id}
                busyAction={busyAction}
                onAccept={() =>
                  void handleAcceptManualOffer(visiblePromptOrder.id)
                }
                onReject={() =>
                  void handleRejectManualOffer(
                    visiblePromptOrder.id,
                    presentedPrompt.offerId
                  )
                }
              />
            ) : (
              /* DOCK INFERIOR IDLE SIN PEDIDOS */
              <section
                aria-label="Estado de autoaceptación y búsqueda de pedidos"
                className="w-full overflow-hidden rounded-t-[24px] border-t border-slate-200 bg-white shadow-[0_-8px_28px_rgba(15,23,42,0.14)]"
              >
                {/* Franja superior: Autoaceptación + Info + Switch */}
                <div
                  className={`border-b px-4 py-2.5 transition-colors ${
                    autoAccept
                      ? 'border-emerald-200 bg-emerald-50'
                      : 'border-slate-200 bg-slate-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Zap
                        className={`h-4 w-4 shrink-0 ${
                          autoAccept ? 'text-emerald-700' : 'text-slate-600'
                        }`}
                      />
                      <span
                        className={`truncate text-sm font-black ${
                          autoAccept ? 'text-emerald-950' : 'text-slate-900'
                        }`}
                      >
                        {autoAccept
                          ? 'Autoaceptación activa'
                          : 'Aceptación manual (30s)'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowAutoAcceptInfo((prev) => !prev)}
                        aria-label="Información sobre autoaceptación"
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-slate-600 hover:bg-white/70 cursor-pointer"
                      >
                        <Info className="h-4 w-4" />
                      </button>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoAccept}
                      aria-label="Cambiar autoaceptación"
                      onClick={handleToggleAutoAccept}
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

                  {showAutoAcceptInfo && (
                    <p className="mt-1.5 text-xs font-bold leading-snug text-slate-700">
                      Cuando está activa, los pedidos cercanos o libres se
                      asignan automáticamente. Si la apagas, tendrás 30s para
                      aceptar o rechazar (y si rechazas, se ocultan 3 min).
                    </p>
                  )}
                </div>

                {/* Franja inferior: búsqueda en Valledupar + GPS + Ganancias hoy */}
                <div className="flex items-center justify-between gap-2 bg-white px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500 animate-pulse" />
                      <p className="truncate text-xs font-black text-slate-900">
                        {coolingDownPendingCount > 0
                          ? `${coolingDownPendingCount} en pausa (3 min)`
                          : 'Buscando domicilios...'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleManualGpsRefresh()}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      {gpsMode === 'real' ? (
                        <Radio className="h-3 w-3 text-emerald-600" />
                      ) : (
                        <LocateFixed className="h-3 w-3 text-amber-600" />
                      )}
                      <span>
                        {gpsMode === 'real'
                          ? 'GPS en vivo'
                          : 'GPS simulado'}
                        {driver.last_location_at
                          ? ` · ${formatColombiaTime(driver.last_location_at)}`
                          : ''}
                      </span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveView('earnings')}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-black text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                  >
                    <Wallet className="h-3.5 w-3.5 text-emerald-700" />
                    <span>
                      Hoy: {formatCOP(dailySummary?.driver_net_earnings ?? 0)}
                    </span>
                  </button>
                </div>
              </section>
            )}
          </div>
        </div>
      )}

      {/* Alertas flotantes (colisión atómica o toast) */}
      {(collisionAlert || feedbackToast) && (
        <div
          className={`pointer-events-none absolute inset-x-3 z-30 space-y-2 ${
            isOnlineMapHome ? 'top-16' : 'top-[72px]'
          }`}
        >
          {collisionAlert && (
            <div
              role="alert"
              className="pointer-events-auto flex items-start justify-between gap-2 rounded-2xl border-2 border-red-600 bg-red-50/98 px-3.5 py-3 text-red-950 shadow-xl"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
                <p className="text-xs font-black leading-snug">
                  {collisionAlert}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCollisionAlert(null)}
                aria-label="Cerrar alerta"
                className="rounded-lg p-0.5 text-red-700 hover:bg-red-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {feedbackToast && (
            <div
              role="status"
              className="pointer-events-auto flex items-center justify-between gap-2 rounded-2xl border border-emerald-600 bg-white/95 px-3.5 py-2.5 text-xs font-black text-slate-900 shadow-lg backdrop-blur-xs"
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>{feedbackToast}</span>
              </div>
              <button
                type="button"
                onClick={() => setFeedbackToast(null)}
                aria-label="Cerrar aviso"
                className="rounded-lg p-0.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Menú lateral deslizable */}
      <DriverSideDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        driver={driver}
        hasActiveOrder={hasActiveOrder}
        todayNetEarnings={dailySummary?.driver_net_earnings ?? 0}
        todayDeliveredCount={dailySummary?.delivered_count ?? 0}
        activeView={activeView}
        onSelectView={setActiveView}
        autoAccept={autoAccept}
        onToggleAutoAccept={handleToggleAutoAccept}
        onOpenChangePassword={() => setShowPasswordModal(true)}
        onLogout={() => void logoutDriver()}
      />

      {/* Modal de cambio de contraseña */}
      <ChangePasswordModal
        open={showPasswordModal}
        onClose={() => setShowPasswordModal(false)}
      />
    </div>
  );
}
