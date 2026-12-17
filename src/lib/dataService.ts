import type {
  AcceptOrderResult,
  AlertSoundConfig,
  AlertSoundPreset,
  CreateAdminInput,
  CreateDriverInput,
  CreateOrderInput,
  DispatchAlert,
  DriverActivityMap,
  DriverActivityRecord,
  DriverDailySummary,
  DriverDisconnectReason,
  InactivityDisconnectConfig,
  Order,
  OrderIntegrityMap,
  OrderIntegrityRecord,
  OrderOffer,
  OrderStepAudit,
  Profile,
} from '@/types/database';
import { getSupabaseClient, hasSupabaseEnv } from '@/lib/supabase';
import {
  buildInitialDemoState,
  DEMO_ADMIN_ID,
  DEMO_DRIVER_1_ID,
  type DemoDatabaseState,
} from '@/lib/demoSeed';
import { DEFAULT_CITY_CENTER, rankNearestAvailableDrivers } from '@/lib/geo';
import { toColombiaDateKey } from '@/lib/format';
import {
  evaluateDriverStepGate,
  haversineDistanceMeters,
  normalizeOrderIntegrityMap,
  ORDER_INTEGRITY_SETTINGS_KEY,
} from '@/lib/orderIntegrity';

const DEMO_DB_STORAGE_KEY = 'domicentral_demo_db_v1';
const DEMO_TAB_SESSION_KEY = 'domicentral_demo_tab_session_v1';
const DEMO_LAST_SESSION_KEY = 'domicentral_demo_last_session_v1';
const ALERT_SOUND_STORAGE_KEY = 'nexa_alert_sound_config_v1';
const INACTIVITY_CONFIG_STORAGE_KEY = 'nexa_inactivity_config_v1';
const DRIVER_ACTIVITY_STORAGE_KEY = 'nexa_driver_activity_v1';
const ORDER_INTEGRITY_STORAGE_KEY = 'domicentral_order_integrity_v1';
const BROADCAST_CHANNEL_NAME = 'domicilios_realtime_v1';
const OFFER_WINDOW_MS = 30_000;

const VALID_ALERT_PRESETS = new Set<AlertSoundPreset>([
  'classic_bell',
  'rappi_chime',
  'moto_siren',
  'soft_radar',
  'custom_audio',
]);

export const DEFAULT_ALERT_SOUND_CONFIG: AlertSoundConfig = {
  preset: 'classic_bell',
  custom_audio_data_url: null,
  custom_audio_name: null,
  volume: 0.9,
  updated_at: '2026-01-01T00:00:00.000Z',
};

export const DEFAULT_INACTIVITY_CONFIG: InactivityDisconnectConfig = {
  auto_enabled: true,
  timeout_minutes: 120,
  updated_at: '2026-01-01T00:00:00.000Z',
};

const COLLISION_MESSAGE = 'Este pedido ya fue tomado por otro repartidor';

let memoryDemoFallback: DemoDatabaseState | null = null;
let supabaseAlertsCache: DispatchAlert[] = [];
const localSubscribers = new Set<() => void>();
let sharedBroadcastChannel: BroadcastChannel | null = null;
let storageListenerBound = false;

function normalizeCommissionRate(raw?: number | null): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return 0.2;
  }
  const decimal = raw > 1 ? raw / 100 : raw;
  const clamped = Math.min(1, Math.max(0, decimal));
  return Math.round(clamped * 10000) / 10000;
}

function normalizeProfileRow(row: Partial<Profile> & { id: string }): Profile {
  return {
    id: row.id,
    full_name: row.full_name?.trim() || 'Usuario sin nombre',
    phone: row.phone ?? null,
    role: row.role === 'admin' ? 'admin' : 'driver',
    vehicle_plate: row.vehicle_plate ?? null,
    is_online: Boolean(row.is_online),
    is_active: row.is_active !== false,
    last_lat:
      row.last_lat !== null && row.last_lat !== undefined
        ? Number(row.last_lat)
        : null,
    last_lng:
      row.last_lng !== null && row.last_lng !== undefined
        ? Number(row.last_lng)
        : null,
    last_location_at: row.last_location_at ?? null,
    commission_rate: normalizeCommissionRate(
      row.commission_rate !== undefined ? Number(row.commission_rate) : 0.2
    ),
    created_at: row.created_at || new Date().toISOString(),
    email: row.email ?? null,
  };
}

function normalizeOrderRow(row: Order): Order {
  return {
    ...row,
    delivery_fee: Math.round(Number(row.delivery_fee) || 0),
    cash_to_collect: Math.round(Number(row.cash_to_collect) || 0),
    pickup_lat:
      row.pickup_lat !== null && row.pickup_lat !== undefined
        ? Number(row.pickup_lat)
        : null,
    pickup_lng:
      row.pickup_lng !== null && row.pickup_lng !== undefined
        ? Number(row.pickup_lng)
        : null,
    delivery_lat:
      row.delivery_lat !== null && row.delivery_lat !== undefined
        ? Number(row.delivery_lat)
        : null,
    delivery_lng:
      row.delivery_lng !== null && row.delivery_lng !== undefined
        ? Number(row.delivery_lng)
        : null,
  };
}

function getBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!sharedBroadcastChannel) {
    sharedBroadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    sharedBroadcastChannel.onmessage = () => {
      localSubscribers.forEach((cb) => cb());
    };
  }
  return sharedBroadcastChannel;
}

function ensureStorageListener(): void {
  if (typeof window === 'undefined' || storageListenerBound) {
    return;
  }
  storageListenerBound = true;
  window.addEventListener('storage', (event) => {
    if (
      event.key === DEMO_DB_STORAGE_KEY ||
      event.key === ALERT_SOUND_STORAGE_KEY ||
      event.key === INACTIVITY_CONFIG_STORAGE_KEY ||
      event.key === DRIVER_ACTIVITY_STORAGE_KEY
    ) {
      localSubscribers.forEach((cb) => cb());
    }
  });
}

function notifyRealtimeSubscribers(): void {
  localSubscribers.forEach((cb) => cb());
  const channel = getBroadcastChannel();
  if (channel) {
    try {
      channel.postMessage({ ts: Date.now() });
    } catch {
      // Ignore BroadcastChannel transient errors
    }
  }
}

function readDemoState(): DemoDatabaseState {
  if (typeof window === 'undefined') {
    if (!memoryDemoFallback) {
      memoryDemoFallback = buildInitialDemoState();
    }
    return memoryDemoFallback;
  }

  try {
    const raw = window.localStorage.getItem(DEMO_DB_STORAGE_KEY);
    if (!raw) {
      const initial = buildInitialDemoState();
      window.localStorage.setItem(DEMO_DB_STORAGE_KEY, JSON.stringify(initial));
      return initial;
    }
    const parsed = JSON.parse(raw) as DemoDatabaseState;
    if (!parsed || !Array.isArray(parsed.profiles) || !Array.isArray(parsed.orders)) {
      const initial = buildInitialDemoState();
      window.localStorage.setItem(DEMO_DB_STORAGE_KEY, JSON.stringify(initial));
      return initial;
    }
    return {
      profiles: parsed.profiles.map((p) => normalizeProfileRow(p)),
      orders: parsed.orders.map((o) => normalizeOrderRow(o)),
      offers: Array.isArray(parsed.offers) ? parsed.offers : [],
      alerts: Array.isArray(parsed.alerts) ? parsed.alerts : [],
      nextOrderNumber: parsed.nextOrderNumber || 1045,
    };
  } catch {
    const initial = buildInitialDemoState();
    return initial;
  }
}

function writeDemoState(next: DemoDatabaseState, broadcast = true): void {
  memoryDemoFallback = next;
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(DEMO_DB_STORAGE_KEY, JSON.stringify(next));
  }
  if (broadcast) {
    notifyRealtimeSubscribers();
  }
}

function setDemoSessionProfileId(profileId: string | null): void {
  if (typeof window === 'undefined') return;
  if (!profileId) {
    window.sessionStorage.removeItem(DEMO_TAB_SESSION_KEY);
    window.localStorage.removeItem(DEMO_LAST_SESSION_KEY);
    return;
  }
  window.sessionStorage.setItem(DEMO_TAB_SESSION_KEY, profileId);
  window.localStorage.setItem(DEMO_LAST_SESSION_KEY, profileId);
}

function getDemoSessionProfileId(): string | null {
  if (typeof window === 'undefined') return null;
  return (
    window.sessionStorage.getItem(DEMO_TAB_SESSION_KEY) ||
    window.localStorage.getItem(DEMO_LAST_SESSION_KEY)
  );
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Asigna una oferta de 25 segundos al siguiente repartidor disponible más cercano en estado Demo,
 * o convierte el pedido a modo 'first_come' creando una alerta para la central si no quedan candidatos.
 */
function advanceNearestOfferInDemoState(
  state: DemoDatabaseState,
  order: Order
): boolean {
  if (order.status !== 'pending' || order.dispatch_mode !== 'nearest') {
    return false;
  }

  const nowMs = Date.now();
  const orderOffers = state.offers.filter((o) => o.order_id === order.id);
  const activeOffer = orderOffers.find(
    (o) => o.status === 'offered' && new Date(o.expires_at).getTime() > nowMs
  );

  if (activeOffer) {
    return false;
  }

  if (order.pickup_lat === null || order.pickup_lng === null) {
    order.dispatch_mode = 'first_come';
    state.alerts.unshift({
      id: makeId('alert'),
      order_id: order.id,
      order_code: order.order_code,
      message: `El pedido ${order.order_code} no tenía pin GPS de recogida y pasó automáticamente a modo Libre.`,
      created_at: new Date().toISOString(),
    });
    return true;
  }

  const triedDriverIds = orderOffers.map((o) => o.driver_id);
  const ranked = rankNearestAvailableDrivers(
    order.pickup_lat,
    order.pickup_lng,
    state.profiles,
    state.orders,
    triedDriverIds
  );

  if (ranked.length === 0) {
    order.dispatch_mode = 'first_come';
    const hadPreviousTries = triedDriverIds.length > 0;
    state.alerts.unshift({
      id: makeId('alert'),
      order_id: order.id,
      order_code: order.order_code,
      message: hadPreviousTries
        ? `Ningún repartidor cercano aceptó el pedido ${order.order_code} tras rondas de 25s. Se liberó a modo Libre para todos.`
        : `No había repartidores conectados y libres con GPS para ${order.order_code}. Se publicó automáticamente en modo Libre.`,
      created_at: new Date().toISOString(),
    });
    return true;
  }

  const winner = ranked[0];
  const newOffer: OrderOffer = {
    id: makeId('offer'),
    order_id: order.id,
    driver_id: winner.driver.id,
    status: 'offered',
    expires_at: new Date(nowMs + OFFER_WINDOW_MS).toISOString(),
    created_at: new Date(nowMs).toISOString(),
  };
  state.offers.push(newOffer);
  return true;
}

export function isDemoMode(): boolean {
  return !hasSupabaseEnv;
}

export async function getCurrentAccessToken(): Promise<string | null> {
  if (isDemoMode()) return null;
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function getCurrentProfile(): Promise<Profile | null> {
  if (isDemoMode()) {
    const state = readDemoState();
    const sessionId = getDemoSessionProfileId();
    if (!sessionId) return null;
    return state.profiles.find((p) => p.id === sessionId) ?? null;
  }

  const supabase = getSupabaseClient();
  if (!supabase) return null;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (!data) return null;
  return normalizeProfileRow({ ...(data as Profile), email: user.email });
}

export async function signInWithPassword(
  email: string,
  password: string
): Promise<{ profile: Profile | null; error?: string }> {
  if (isDemoMode()) {
    const state = readDemoState();
    const normalizedEmail = email.trim().toLowerCase();
    const matched = state.profiles.find(
      (p) => (p.email || '').toLowerCase() === normalizedEmail
    );
    if (!matched) {
      return {
        profile: null,
        error:
          'Correo no encontrado en Modo Demo. Usa central@domicentral.co, jhon.mendez@domicentral.co o los botones de Modo Demo Rápido.',
      };
    }
    if (password.length < 4) {
      return {
        profile: null,
        error: 'La contraseña debe tener al menos 4 caracteres.',
      };
    }
    setDemoSessionProfileId(matched.id);
    notifyRealtimeSubscribers();
    return { profile: matched };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return { profile: null, error: 'Cliente Supabase no configurado.' };
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.user) {
    return {
      profile: null,
      error: error?.message || 'Correo o contraseña incorrectos.',
    };
  }

  if (data.session) {
    await supabase.auth.setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });
  }

  const { data: profileData, error: profileErr } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', data.user.id)
    .maybeSingle();

  if (profileErr) {
    return {
      profile: null,
      error: `Error al consultar perfil: ${profileErr.message}`,
    };
  }

  if (!profileData) {
    return {
      profile: null,
      error:
        'Tu cuenta aún no tiene un perfil habilitado. Contacta al administrador.',
    };
  }

  return {
    profile: normalizeProfileRow({
      ...(profileData as Profile),
      email: data.user.email,
    }),
  };
}

export async function loginDemoAsAdmin(): Promise<Profile> {
  const state = readDemoState();
  let admin =
    state.profiles.find((p) => p.id === DEMO_ADMIN_ID) ||
    state.profiles.find((p) => p.role === 'admin');

  if (!admin) {
    admin = {
      id: DEMO_ADMIN_ID,
      full_name: 'Laura Gómez (Central Bogotá)',
      phone: '3104567890',
      role: 'admin',
      vehicle_plate: null,
      is_online: true,
      is_active: true,
      last_lat: DEFAULT_CITY_CENTER.lat,
      last_lng: DEFAULT_CITY_CENTER.lng,
      last_location_at: new Date().toISOString(),
      commission_rate: 0,
      created_at: new Date().toISOString(),
      email: 'central@domicentral.co',
    };
    state.profiles.unshift(admin);
    writeDemoState(state, false);
  }

  setDemoSessionProfileId(admin.id);
  notifyRealtimeSubscribers();
  return admin;
}

export async function loginDemoAsDriver(driverId?: string): Promise<Profile> {
  const state = readDemoState();
  const drivers = state.profiles.filter((p) => p.role === 'driver');
  const chosen =
    (driverId ? drivers.find((d) => d.id === driverId) : undefined) ||
    drivers.find((d) => d.id === DEMO_DRIVER_1_ID) ||
    drivers[0];

  if (!chosen) {
    throw new Error('No hay repartidores registrados en los datos demo.');
  }

  setDemoSessionProfileId(chosen.id);
  notifyRealtimeSubscribers();
  return chosen;
}

export async function signOutUser(): Promise<void> {
  if (isDemoMode()) {
    setDemoSessionProfileId(null);
    notifyRealtimeSubscribers();
    return;
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    await supabase.auth.signOut();
  }
}

export async function resetDemoData(): Promise<void> {
  const fresh = buildInitialDemoState();
  writeDemoState(fresh, true);
}

export async function getOrders(): Promise<Order[]> {
  if (isDemoMode()) {
    const state = readDemoState();
    return [...state.orders].sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }

  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .order('created_at', { ascending: false });

  if (error || !data) return [];
  return (data as Order[]).map((o) => normalizeOrderRow(o));
}

export async function createOrder(input: CreateOrderInput): Promise<Order> {
  const cleanFee = Math.max(0, Math.round(Number(input.delivery_fee) || 0));
  const cleanCash = Math.max(0, Math.round(Number(input.cash_to_collect) || 0));
  const requestedMode = input.dispatch_mode ?? 'first_come';

  if (isDemoMode()) {
    const state = readDemoState();
    const nowIso = new Date().toISOString();
    const codeNumber = state.nextOrderNumber || 1043;
    state.nextOrderNumber = codeNumber + 1;

    const newOrder: Order = {
      id: makeId('order'),
      order_code: `#${codeNumber}`,
      client_name: input.client_name?.trim() || null,
      client_phone: input.client_phone?.trim() || null,
      pickup_address: input.pickup_address.trim(),
      pickup_lat:
        typeof input.pickup_lat === 'number' && Number.isFinite(input.pickup_lat)
          ? input.pickup_lat
          : null,
      pickup_lng:
        typeof input.pickup_lng === 'number' && Number.isFinite(input.pickup_lng)
          ? input.pickup_lng
          : null,
      delivery_address: input.delivery_address.trim(),
      delivery_lat:
        typeof input.delivery_lat === 'number' &&
        Number.isFinite(input.delivery_lat)
          ? input.delivery_lat
          : null,
      delivery_lng:
        typeof input.delivery_lng === 'number' &&
        Number.isFinite(input.delivery_lng)
          ? input.delivery_lng
          : null,
      notes: input.notes?.trim() || null,
      delivery_fee: cleanFee,
      cash_to_collect: cleanCash,
      payment_method: input.payment_method,
      dispatch_mode: requestedMode,
      status: 'pending',
      driver_id: null,
      created_at: nowIso,
      accepted_at: null,
      picked_up_at: null,
      delivered_at: null,
    };

    state.orders.unshift(newOrder);

    if (newOrder.dispatch_mode === 'nearest') {
      advanceNearestOfferInDemoState(state, newOrder);
    }

    writeDemoState(state, true);
    return newOrder;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Cliente Supabase no disponible.');
  }

  const { data, error } = await supabase
    .from('orders')
    .insert({
      client_name: input.client_name?.trim() || null,
      client_phone: input.client_phone?.trim() || null,
      pickup_address: input.pickup_address.trim(),
      pickup_lat: input.pickup_lat ?? null,
      pickup_lng: input.pickup_lng ?? null,
      delivery_address: input.delivery_address.trim(),
      delivery_lat: input.delivery_lat ?? null,
      delivery_lng: input.delivery_lng ?? null,
      notes: input.notes?.trim() || null,
      delivery_fee: cleanFee,
      cash_to_collect: cleanCash,
      payment_method: input.payment_method,
      dispatch_mode: requestedMode,
      status: 'pending',
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'No se pudo crear el pedido.');
  }

  const created = normalizeOrderRow(data as Order);

  if (created.dispatch_mode === 'nearest' && typeof fetch !== 'undefined') {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (accessToken) {
        const res = await fetch('/api/dispatch/nearest', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            action: 'dispatch_order',
            orderId: created.id,
          }),
        });
        const json = (await res.json()) as { alerts?: DispatchAlert[] };
        if (Array.isArray(json.alerts) && json.alerts.length > 0) {
          supabaseAlertsCache = [...json.alerts, ...supabaseAlertsCache];
        }
      }
    } catch {
      // Non-fatal: periodic tickNearestOffers handles retry
    }
  }

  notifyRealtimeSubscribers();
  return created;
}

export async function acceptOrder(
  orderId: string,
  driverId: string
): Promise<AcceptOrderResult> {
  if (isDemoMode()) {
    const state = readDemoState();
    const driver = state.profiles.find((p) => p.id === driverId);
    if (driver && driver.is_active === false) {
      return {
        success: false,
        message:
          'Tu cuenta está suspendida por la central. Comunícate para habilitar tu servicio.',
      };
    }

    if (driver && !driver.is_online) {
      return {
        success: false,
        message: 'Debes estar conectado para aceptar pedidos.',
      };
    }

    const order = state.orders.find((o) => o.id === orderId);

    if (!order || order.status !== 'pending') {
      return {
        success: false,
        message: COLLISION_MESSAGE,
      };
    }

    const nowMs = Date.now();
    if (order.dispatch_mode === 'nearest') {
      const otherActiveOffer = state.offers.find(
        (o) =>
          o.order_id === orderId &&
          o.driver_id !== driverId &&
          o.status === 'offered' &&
          new Date(o.expires_at).getTime() > nowMs
      );
      if (otherActiveOffer) {
        return {
          success: false,
          message: COLLISION_MESSAGE,
        };
      }
    }

    const nowIso = new Date(nowMs).toISOString();
    order.status = 'accepted';
    order.driver_id = driverId;
    order.accepted_at = nowIso;

    state.offers.forEach((offer) => {
      if (offer.order_id === orderId && offer.status === 'offered') {
        offer.status = offer.driver_id === driverId ? 'accepted' : 'expired';
      }
    });

    writeDemoState(state, true);
    return {
      success: true,
      message: 'Pedido asignado correctamente',
      order: { ...order },
    };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return { success: false, message: 'Cliente Supabase no disponible.' };
  }

  const { data, error } = await supabase.rpc('accept_order', {
    p_order_id: orderId,
    p_driver_id: driverId,
  });

  if (error) {
    return {
      success: false,
      message: error.message || COLLISION_MESSAGE,
    };
  }

  const rpcResult = data as { success?: boolean; message?: string } | null;
  if (!rpcResult || !rpcResult.success) {
    return {
      success: false,
      message: rpcResult?.message || COLLISION_MESSAGE,
    };
  }

  const { data: updatedOrder } = await supabase
    .from('orders')
    .select('*')
    .eq('id', orderId)
    .maybeSingle();

  notifyRealtimeSubscribers();
  return {
    success: true,
    message: rpcResult.message || 'Pedido asignado correctamente',
    order: updatedOrder ? normalizeOrderRow(updatedOrder as Order) : undefined,
  };
}

export interface UpdateOrderStatusOptions {
  driverLat?: number | null;
  driverLng?: number | null;
  gpsAccuracy?: number | null;
  gpsSimulated?: boolean;
  forceByAdmin?: boolean;
}

function readCachedOrderIntegrityMap(): OrderIntegrityMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ORDER_INTEGRITY_STORAGE_KEY);
    if (!raw) return {};
    return normalizeOrderIntegrityMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

function writeCachedOrderIntegrityMap(map: OrderIntegrityMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      ORDER_INTEGRITY_STORAGE_KEY,
      JSON.stringify(map)
    );
  } catch {
    // Ignorar errores de cuota
  }
}

export async function updateOrderStatus(
  orderId: string,
  status: 'picked_up' | 'delivered' | 'cancelled',
  options?: UpdateOrderStatusOptions
): Promise<Order> {
  const nowIso = new Date().toISOString();

  if (status === 'picked_up' || status === 'delivered') {
    if (isDemoMode()) {
      const state = readDemoState();
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) {
        throw new Error('Pedido no encontrado.');
      }

      const driverLat =
        typeof options?.driverLat === 'number' &&
        Number.isFinite(options.driverLat)
          ? options.driverLat
          : null;
      const driverLng =
        typeof options?.driverLng === 'number' &&
        Number.isFinite(options.driverLng)
          ? options.driverLng
          : null;
      const gpsSimulated = Boolean(options?.gpsSimulated);
      const forcedByAdmin = Boolean(options?.forceByAdmin);

      let distanceToTargetM: number | null = null;
      if (!forcedByAdmin) {
        const gate = evaluateDriverStepGate(order, status, {
          driverLat,
          driverLng,
          gpsSimulated,
          nowMs: Date.now(),
          allowSimulatedGps: true,
        });
        if (!gate.allowed) {
          throw new Error(gate.message);
        }
        distanceToTargetM = gate.distanceMeters;
      } else {
        const targetLat =
          status === 'picked_up' ? order.pickup_lat : order.delivery_lat;
        const targetLng =
          status === 'picked_up' ? order.pickup_lng : order.delivery_lng;
        if (
          driverLat !== null &&
          driverLng !== null &&
          typeof targetLat === 'number' &&
          typeof targetLng === 'number'
        ) {
          distanceToTargetM = haversineDistanceMeters(
            driverLat,
            driverLng,
            targetLat,
            targetLng
          );
        }
      }

      const wasAccepted = order.status === 'accepted';
      order.status = status;
      if (status === 'picked_up') {
        order.picked_up_at = order.picked_up_at || nowIso;
      } else {
        if (forcedByAdmin && wasAccepted && !order.picked_up_at) {
          order.picked_up_at = nowIso;
        }
        order.delivered_at = nowIso;
      }

      writeDemoState(state, true);

      const integrityMap = { ...readCachedOrderIntegrityMap() };
      const prevRecord = integrityMap[orderId];
      const auditEntry: OrderStepAudit = {
        at: nowIso,
        actor_role: forcedByAdmin ? 'admin' : 'driver',
        forced_by_admin: forcedByAdmin,
        driver_lat: forcedByAdmin ? null : driverLat,
        driver_lng: forcedByAdmin ? null : driverLng,
        distance_to_target_m: forcedByAdmin ? null : distanceToTargetM,
        gps_simulated: forcedByAdmin ? false : gpsSimulated,
        gps_accuracy_m:
          !forcedByAdmin &&
          typeof options?.gpsAccuracy === 'number' &&
          Number.isFinite(options.gpsAccuracy)
            ? Math.round(options.gpsAccuracy)
            : null,
      };
      const nextRecord: OrderIntegrityRecord = {
        order_id: orderId,
        pickup:
          status === 'picked_up'
            ? auditEntry
            : prevRecord?.pickup ??
              (forcedByAdmin && wasAccepted ? auditEntry : undefined),
        delivery: status === 'delivered' ? auditEntry : prevRecord?.delivery,
        updated_at: nowIso,
      };
      integrityMap[orderId] = nextRecord;
      writeCachedOrderIntegrityMap(integrityMap);
      notifyRealtimeSubscribers();

      return { ...order };
    }

    const supabase = getSupabaseClient();
    if (!supabase) throw new Error('Cliente Supabase no disponible.');

    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (!accessToken) {
      throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
    }

    const response = await fetch('/api/orders/status', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        orderId,
        status,
        driverLat: options?.driverLat ?? null,
        driverLng: options?.driverLng ?? null,
        gpsAccuracy: options?.gpsAccuracy ?? null,
        gpsSimulated: Boolean(options?.gpsSimulated),
        forceByAdmin: Boolean(options?.forceByAdmin),
      }),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
      order?: Order;
      audit?: OrderIntegrityRecord;
    };

    if (!response.ok || !payload.order) {
      throw new Error(
        payload.error || 'No se pudo actualizar el estado del pedido.'
      );
    }

    if (payload.audit) {
      const cached = { ...readCachedOrderIntegrityMap() };
      cached[orderId] = payload.audit;
      writeCachedOrderIntegrityMap(cached);
    }

    notifyRealtimeSubscribers();
    return normalizeOrderRow(payload.order);
  }

  if (isDemoMode()) {
    const state = readDemoState();
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) {
      throw new Error('Pedido no encontrado.');
    }

    order.status = status;
    state.offers.forEach((o) => {
      if (o.order_id === orderId && o.status === 'offered') {
        o.status = 'expired';
      }
    });

    writeDemoState(state, true);
    return { ...order };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { data, error } = await supabase
    .from('orders')
    .update({ status })
    .eq('id', orderId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'No se pudo actualizar el pedido.');
  }

  await supabase
    .from('order_offers')
    .update({ status: 'expired' })
    .eq('order_id', orderId)
    .eq('status', 'offered');

  notifyRealtimeSubscribers();
  return normalizeOrderRow(data as Order);
}

export async function cancelOrder(orderId: string): Promise<Order> {
  return updateOrderStatus(orderId, 'cancelled');
}

export async function reassignOrder(
  orderId: string,
  driverId: string
): Promise<Order> {
  const nowIso = new Date().toISOString();

  if (isDemoMode()) {
    const state = readDemoState();
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) throw new Error('Pedido no encontrado.');

    order.driver_id = driverId;
    if (order.status === 'pending' || order.status === 'cancelled') {
      order.status = 'accepted';
    }
    if (!order.accepted_at) {
      order.accepted_at = nowIso;
    }

    state.offers.forEach((o) => {
      if (o.order_id === orderId && o.status === 'offered') {
        o.status = o.driver_id === driverId ? 'accepted' : 'expired';
      }
    });

    writeDemoState(state, true);
    return { ...order };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { data, error } = await supabase
    .from('orders')
    .update({
      driver_id: driverId,
      status: 'accepted',
      accepted_at: nowIso,
    })
    .eq('id', orderId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'No se pudo reasignar el pedido.');
  }

  await supabase
    .from('order_offers')
    .update({ status: 'expired' })
    .eq('order_id', orderId)
    .eq('status', 'offered');

  notifyRealtimeSubscribers();
  return normalizeOrderRow(data as Order);
}

export async function releaseOrder(orderId: string): Promise<Order> {
  if (isDemoMode()) {
    const state = readDemoState();
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) throw new Error('Pedido no encontrado.');

    order.status = 'pending';
    order.dispatch_mode = 'first_come';
    order.driver_id = null;
    order.accepted_at = null;
    order.picked_up_at = null;

    state.offers.forEach((o) => {
      if (o.order_id === orderId && o.status === 'offered') {
        o.status = 'expired';
      }
    });

    writeDemoState(state, true);
    return { ...order };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { data, error } = await supabase
    .from('orders')
    .update({
      status: 'pending',
      dispatch_mode: 'first_come',
      driver_id: null,
      accepted_at: null,
      picked_up_at: null,
    })
    .eq('id', orderId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'No se pudo liberar el pedido.');
  }

  await supabase
    .from('order_offers')
    .update({ status: 'expired' })
    .eq('order_id', orderId)
    .eq('status', 'offered');

  notifyRealtimeSubscribers();
  return normalizeOrderRow(data as Order);
}

export async function getDrivers(): Promise<Profile[]> {
  if (isDemoMode()) {
    const state = readDemoState();
    return state.profiles.filter((p) => p.role === 'driver');
  }

  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('role', 'driver')
    .order('created_at', { ascending: true });

  if (error || !data) return [];
  return (data as Profile[]).map((p) => normalizeProfileRow(p));
}

export async function createDriver(input: CreateDriverInput): Promise<Profile> {
  const normalizedRate = normalizeCommissionRate(input.commission_rate);
  const cleanPlate = input.vehicle_plate?.trim().toUpperCase() || null;
  const cleanPhone = input.phone?.trim() || null;

  if (isDemoMode()) {
    const state = readDemoState();
    const jitterLat = (Math.random() - 0.5) * 0.016;
    const jitterLng = (Math.random() - 0.5) * 0.016;
    const newDriver: Profile = {
      id: makeId('driver'),
      full_name: input.full_name.trim(),
      phone: cleanPhone,
      role: 'driver',
      vehicle_plate: cleanPlate,
      is_online: false,
      is_active: true,
      last_lat: Math.round((DEFAULT_CITY_CENTER.lat + jitterLat) * 10000) / 10000,
      last_lng: Math.round((DEFAULT_CITY_CENTER.lng + jitterLng) * 10000) / 10000,
      last_location_at: new Date().toISOString(),
      commission_rate: normalizedRate,
      created_at: new Date().toISOString(),
      email: input.email?.trim() || null,
    };

    state.profiles.push(newDriver);
    writeDemoState(state, true);
    return newDriver;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
  }

  const response = await fetch('/api/admin/drivers', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      full_name: input.full_name.trim(),
      phone: cleanPhone,
      vehicle_plate: cleanPlate,
      commission_rate: normalizedRate,
      email: input.email?.trim() || '',
      password: input.password || '',
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    profile?: Profile;
    error?: string;
  };

  if (!response.ok || !payload.profile) {
    throw new Error(
      payload.error || 'No fue posible registrar el repartidor.'
    );
  }

  notifyRealtimeSubscribers();
  return normalizeProfileRow(payload.profile);
}

export async function getAdmins(): Promise<Profile[]> {
  if (isDemoMode()) {
    const state = readDemoState();
    return state.profiles.filter((p) => p.role === 'admin');
  }

  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('role', 'admin')
    .order('created_at', { ascending: true });

  if (error || !data) return [];
  return (data as Profile[]).map((p) => normalizeProfileRow(p));
}

export async function createAdminUser(input: CreateAdminInput): Promise<Profile> {
  const cleanPhone = input.phone?.trim() || null;

  if (isDemoMode()) {
    const state = readDemoState();
    const newAdmin: Profile = {
      id: makeId('admin'),
      full_name: input.full_name.trim(),
      phone: cleanPhone,
      role: 'admin',
      vehicle_plate: null,
      is_online: true,
      is_active: true,
      last_lat: DEFAULT_CITY_CENTER.lat,
      last_lng: DEFAULT_CITY_CENTER.lng,
      last_location_at: new Date().toISOString(),
      commission_rate: 0,
      created_at: new Date().toISOString(),
      email: input.email.trim().toLowerCase(),
    };
    state.profiles.push(newAdmin);
    writeDemoState(state, true);
    return newAdmin;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
  }

  const response = await fetch('/api/admin/drivers', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      role: 'admin',
      full_name: input.full_name.trim(),
      email: input.email.trim().toLowerCase(),
      password: input.password,
      phone: cleanPhone,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    profile?: Profile;
    error?: string;
  };

  if (!response.ok || !payload.profile) {
    throw new Error(
      payload.error || 'No fue posible registrar el administrador.'
    );
  }

  notifyRealtimeSubscribers();
  return normalizeProfileRow(payload.profile);
}

export async function updateProfileName(
  profileId: string,
  fullName: string
): Promise<Profile> {
  const trimmed = fullName.trim();
  if (!trimmed) {
    throw new Error('El nombre no puede estar vacío.');
  }

  if (isDemoMode()) {
    const state = readDemoState();
    const target = state.profiles.find((p) => p.id === profileId);
    if (!target) throw new Error('Usuario no encontrado.');
    target.full_name = trimmed;
    writeDemoState(state, true);
    return { ...target };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { data, error } = await supabase
    .from('profiles')
    .update({ full_name: trimmed })
    .eq('id', profileId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'No fue posible actualizar el nombre.');
  }

  notifyRealtimeSubscribers();
  return normalizeProfileRow(data as Profile);
}

export async function deleteUserAccount(
  userId: string,
  role: 'admin' | 'driver'
): Promise<void> {
  const targetId = userId.trim();
  if (!targetId) {
    throw new Error('Falta identificar el usuario a eliminar.');
  }

  if (isDemoMode()) {
    const activeDemoId = getDemoSessionProfileId();
    if (activeDemoId && targetId === activeDemoId) {
      throw new Error(
        'No puedes eliminar tu propia cuenta mientras tienes sesión iniciada.'
      );
    }

    const state = readDemoState();
    const target = state.profiles.find((p) => p.id === targetId);
    if (!target || target.role !== role) {
      throw new Error('Usuario no encontrado.');
    }

    if (role === 'admin') {
      const remainingActiveAdmins = state.profiles.filter(
        (p) => p.role === 'admin' && p.is_active && p.id !== targetId
      );
      if (remainingActiveAdmins.length < 1) {
        throw new Error(
          'Debe quedar al menos un administrador activo en la central.'
        );
      }
    } else {
      const activeOrder = state.orders.find(
        (o) =>
          o.driver_id === targetId &&
          (o.status === 'accepted' || o.status === 'picked_up')
      );
      if (activeOrder) {
        throw new Error(
          `Este repartidor tiene el pedido ${activeOrder.order_code} en curso. Primero libéralo, reasígnalo o finalízalo antes de eliminarlo.`
        );
      }

      state.offers = state.offers.filter((off) => off.driver_id !== targetId);
      state.orders = state.orders.map((ord) =>
        ord.driver_id === targetId ? { ...ord, driver_id: null } : ord
      );

      const actMap = { ...readCachedDriverActivityMap() };
      if (targetId in actMap) {
        delete actMap[targetId];
        writeCachedDriverActivityMap(actMap);
      }
    }

    state.profiles = state.profiles.filter((p) => p.id !== targetId);
    writeDemoState(state, true);
    notifyRealtimeSubscribers();
    return;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
  }

  const response = await fetch('/api/admin/drivers', {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ userId: targetId, role }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
  };

  if (!response.ok) {
    throw new Error(payload.error || 'No fue posible eliminar la cuenta.');
  }

  if (role === 'driver') {
    const actMap = { ...readCachedDriverActivityMap() };
    if (targetId in actMap) {
      delete actMap[targetId];
      writeCachedDriverActivityMap(actMap);
    }
  }

  notifyRealtimeSubscribers();
}

export async function changeMyPassword(newPassword: string): Promise<void> {
  if (newPassword.length < 6) {
    throw new Error('La nueva contraseña debe tener al menos 6 caracteres.');
  }

  if (isDemoMode()) {
    return;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) {
    throw new Error(
      error.message || 'No fue posible actualizar tu contraseña.'
    );
  }
}

export async function updateDriverCommission(
  driverId: string,
  commissionRate: number
): Promise<Profile> {
  const normalizedRate = normalizeCommissionRate(commissionRate);

  if (isDemoMode()) {
    const state = readDemoState();
    const driver = state.profiles.find((p) => p.id === driverId);
    if (!driver) throw new Error('Repartidor no encontrado.');
    driver.commission_rate = normalizedRate;
    writeDemoState(state, true);
    return { ...driver };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { data, error } = await supabase
    .from('profiles')
    .update({ commission_rate: normalizedRate })
    .eq('id', driverId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'No se pudo actualizar la comisión.');
  }

  notifyRealtimeSubscribers();
  return normalizeProfileRow(data as Profile);
}

export async function setDriverOnline(
  driverId: string,
  isOnline: boolean,
  coords?: { lat: number; lng: number }
): Promise<Profile> {
  const nowIso = new Date().toISOString();

  if (isDemoMode()) {
    const state = readDemoState();
    const driver = state.profiles.find((p) => p.id === driverId);
    if (!driver) throw new Error('Repartidor no encontrado.');

    if (isOnline && driver.is_active === false) {
      throw new Error(
        'Tu cuenta está suspendida por la central. Comunícate para habilitar tu servicio.'
      );
    }

    driver.is_online = isOnline;
    if (!isOnline) {
      state.offers.forEach((offer) => {
        if (offer.driver_id === driverId && offer.status === 'offered') {
          offer.status = 'expired';
        }
      });
    }
    if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)) {
      driver.last_lat = coords.lat;
      driver.last_lng = coords.lng;
      driver.last_location_at = nowIso;
    } else if (isOnline && (driver.last_lat === null || driver.last_lng === null)) {
      driver.last_lat = DEFAULT_CITY_CENTER.lat;
      driver.last_lng = DEFAULT_CITY_CENTER.lng;
      driver.last_location_at = nowIso;
    }

    writeDemoState(state, true);
    return { ...driver };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const patch: Record<string, unknown> = { is_online: isOnline };
  if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)) {
    patch.last_lat = coords.lat;
    patch.last_lng = coords.lng;
    patch.last_location_at = nowIso;
  }

  const { data, error } = await supabase
    .from('profiles')
    .update(patch)
    .eq('id', driverId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'No se pudo cambiar estado de conexión.');
  }

  notifyRealtimeSubscribers();
  return normalizeProfileRow(data as Profile);
}

export async function setDriverAccountActive(
  driverId: string,
  isActive: boolean
): Promise<Profile> {
  if (isDemoMode()) {
    const state = readDemoState();
    const driver = state.profiles.find((p) => p.id === driverId);
    if (!driver) throw new Error('Repartidor no encontrado.');

    driver.is_active = isActive;
    if (!isActive) {
      driver.is_online = false;
      state.offers.forEach((offer) => {
        if (offer.driver_id === driverId && offer.status === 'offered') {
          offer.status = 'expired';
        }
      });
    }

    writeDemoState(state, true);
    return { ...driver };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const patch = isActive
    ? { is_active: true }
    : { is_active: false, is_online: false };

  const { data, error } = await supabase
    .from('profiles')
    .update(patch)
    .eq('id', driverId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(
      error?.message || 'No se pudo cambiar el estado de la cuenta.'
    );
  }

  if (!isActive) {
    await supabase
      .from('order_offers')
      .update({ status: 'expired' })
      .eq('driver_id', driverId)
      .eq('status', 'offered');
  }

  notifyRealtimeSubscribers();
  return normalizeProfileRow(data as Profile);
}

export async function suspendAllDrivers(): Promise<number> {
  if (isDemoMode()) {
    const state = readDemoState();
    let count = 0;
    state.profiles.forEach((p) => {
      if (p.role === 'driver') {
        if (p.is_active !== false || p.is_online) {
          count += 1;
        }
        p.is_active = false;
        p.is_online = false;
      }
    });
    state.offers.forEach((offer) => {
      if (offer.status === 'offered') {
        offer.status = 'expired';
      }
    });
    writeDemoState(state, true);
    return count;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { data, error } = await supabase
    .from('profiles')
    .update({ is_active: false, is_online: false })
    .eq('role', 'driver')
    .select('id');

  if (error) {
    throw new Error(
      error.message || 'No se pudo pausar la flota de repartidores.'
    );
  }

  await supabase
    .from('order_offers')
    .update({ status: 'expired' })
    .eq('status', 'offered');

  notifyRealtimeSubscribers();
  return data?.length ?? 0;
}

export async function updateDriverLocation(
  driverId: string,
  lat: number,
  lng: number
): Promise<Profile> {
  const nowIso = new Date().toISOString();

  if (isDemoMode()) {
    const state = readDemoState();
    const driver = state.profiles.find((p) => p.id === driverId);
    if (!driver) throw new Error('Repartidor no encontrado.');

    driver.last_lat = lat;
    driver.last_lng = lng;
    driver.last_location_at = nowIso;
    writeDemoState(state, true);
    return { ...driver };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { data, error } = await supabase
    .from('profiles')
    .update({
      last_lat: lat,
      last_lng: lng,
      last_location_at: nowIso,
    })
    .eq('id', driverId)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'No se pudo actualizar ubicación GPS.');
  }

  notifyRealtimeSubscribers();
  return normalizeProfileRow(data as Profile);
}

export async function getOffers(): Promise<OrderOffer[]> {
  if (isDemoMode()) {
    const state = readDemoState();
    return [...state.offers];
  }

  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data } = await supabase
    .from('order_offers')
    .select('*')
    .order('created_at', { ascending: false });

  return (data as OrderOffer[]) || [];
}

export async function getActiveOfferForDriver(
  driverId: string
): Promise<{ offer: OrderOffer; order: Order } | null> {
  const nowMs = Date.now();

  if (isDemoMode()) {
    const state = readDemoState();
    const offer = state.offers.find(
      (o) =>
        o.driver_id === driverId &&
        o.status === 'offered' &&
        new Date(o.expires_at).getTime() > nowMs
    );
    if (!offer) return null;

    const order = state.orders.find(
      (ord) => ord.id === offer.order_id && ord.status === 'pending'
    );
    if (!order) return null;

    return { offer: { ...offer }, order: { ...order } };
  }

  const supabase = getSupabaseClient();
  if (!supabase) return null;

  const { data: offers } = await supabase
    .from('order_offers')
    .select('*')
    .eq('driver_id', driverId)
    .eq('status', 'offered')
    .gt('expires_at', new Date(nowMs).toISOString())
    .order('created_at', { ascending: false })
    .limit(1);

  const activeOffer = (offers as OrderOffer[] | null)?.[0];
  if (!activeOffer) return null;

  const { data: orderData } = await supabase
    .from('orders')
    .select('*')
    .eq('id', activeOffer.order_id)
    .eq('status', 'pending')
    .maybeSingle();

  if (!orderData) return null;
  return {
    offer: activeOffer,
    order: normalizeOrderRow(orderData as Order),
  };
}

export async function rejectOrderOffer(
  offerId: string,
  driverId: string
): Promise<void> {
  if (isDemoMode()) {
    const state = readDemoState();
    const offer = state.offers.find(
      (o) => o.id === offerId && o.driver_id === driverId
    );
    if (!offer) return;

    offer.status = 'rejected';
    const order = state.orders.find((ord) => ord.id === offer.order_id);
    if (order && order.status === 'pending' && order.dispatch_mode === 'nearest') {
      advanceNearestOfferInDemoState(state, order);
    }
    writeDemoState(state, true);
    return;
  }

  if (typeof fetch !== 'undefined') {
    const token = await getCurrentAccessToken();
    if (token) {
      const res = await fetch('/api/dispatch/nearest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'reject', offerId }),
      });
      const json = (await res.json()) as { alerts?: DispatchAlert[] };
      if (Array.isArray(json.alerts) && json.alerts.length > 0) {
        supabaseAlertsCache = [...json.alerts, ...supabaseAlertsCache];
      }
    }
  }
  notifyRealtimeSubscribers();
}

export async function tickNearestOffers(): Promise<void> {
  if (isDemoMode()) {
    const state = readDemoState();
    const nowMs = Date.now();
    let changed = false;

    for (const offer of state.offers) {
      if (
        offer.status === 'offered' &&
        new Date(offer.expires_at).getTime() <= nowMs
      ) {
        offer.status = 'expired';
        changed = true;
      }
    }

    for (const order of state.orders) {
      if (order.status === 'pending' && order.dispatch_mode === 'nearest') {
        const rotated = advanceNearestOfferInDemoState(state, order);
        if (rotated) {
          changed = true;
        }
      }
    }

    if (changed) {
      writeDemoState(state, true);
    }
    return;
  }

  if (typeof fetch !== 'undefined') {
    try {
      const token = await getCurrentAccessToken();
      if (!token) return;
      const res = await fetch('/api/dispatch/nearest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'tick' }),
      });
      const json = (await res.json()) as { alerts?: DispatchAlert[] };
      if (Array.isArray(json.alerts) && json.alerts.length > 0) {
        supabaseAlertsCache = [...json.alerts, ...supabaseAlertsCache];
        notifyRealtimeSubscribers();
      }
    } catch {
      // Ignore transient network tick error
    }
  }
}

export async function getDispatchAlerts(): Promise<DispatchAlert[]> {
  if (isDemoMode()) {
    const state = readDemoState();
    return [...state.alerts];
  }
  return [...supabaseAlertsCache];
}

export async function dismissDispatchAlert(alertId: string): Promise<void> {
  if (isDemoMode()) {
    const state = readDemoState();
    state.alerts = state.alerts.filter((a) => a.id !== alertId);
    writeDemoState(state, true);
    return;
  }
  supabaseAlertsCache = supabaseAlertsCache.filter((a) => a.id !== alertId);
  notifyRealtimeSubscribers();
}

export function computeDailyFinances(
  dateKey: string,
  drivers: Profile[],
  orders: Order[]
): DriverDailySummary[] {
  const deliveredOnDate = orders.filter(
    (order) =>
      order.status === 'delivered' &&
      Boolean(order.driver_id) &&
      toColombiaDateKey(order.delivered_at || order.created_at) === dateKey
  );

  return drivers
    .filter((d) => d.role === 'driver')
    .map((driver) => {
      const driverOrders = deliveredOnDate.filter(
        (o) => o.driver_id === driver.id
      );
      const totalDeliveryFees = driverOrders.reduce(
        (acc, o) => acc + (Math.round(o.delivery_fee) || 0),
        0
      );
      const rate = normalizeCommissionRate(driver.commission_rate);
      const centralCommission = Math.round(totalDeliveryFees * rate);
      const driverNetEarnings = totalDeliveryFees - centralCommission;
      const totalCashCollected = driverOrders.reduce(
        (acc, o) => acc + (Math.round(o.cash_to_collect) || 0),
        0
      );

      return {
        driver,
        delivered_count: driverOrders.length,
        total_delivery_fees: totalDeliveryFees,
        central_commission: centralCommission,
        driver_net_earnings: driverNetEarnings,
        total_cash_collected: totalCashCollected,
      };
    });
}

let memoryAlertSoundConfig: AlertSoundConfig | null = null;
let inFlightSoundConfigPromise: Promise<AlertSoundConfig> | null = null;

function isSameTimestamp(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const pa = Date.parse(a);
  const pb = Date.parse(b);
  return Number.isFinite(pa) && Number.isFinite(pb) && pa === pb;
}

function normalizeAlertSoundConfig(
  raw?: Partial<AlertSoundConfig> | null
): AlertSoundConfig {
  const preset =
    raw?.preset && VALID_ALERT_PRESETS.has(raw.preset)
      ? raw.preset
      : 'classic_bell';
  const rawVol = Number(raw?.volume ?? 0.9);
  const volume = Number.isFinite(rawVol)
    ? Math.min(1, Math.max(0.3, Math.round(rawVol * 100) / 100))
    : 0.9;
  const customDataUrl =
    typeof raw?.custom_audio_data_url === 'string' &&
    raw.custom_audio_data_url.startsWith('data:audio/')
      ? raw.custom_audio_data_url
      : null;

  return {
    preset: preset === 'custom_audio' && !customDataUrl ? 'classic_bell' : preset,
    custom_audio_data_url: customDataUrl,
    custom_audio_name:
      typeof raw?.custom_audio_name === 'string' && raw.custom_audio_name.trim()
        ? raw.custom_audio_name.trim()
        : null,
    volume,
    updated_at: raw?.updated_at || new Date().toISOString(),
  };
}

function readCachedAlertSoundConfig(): AlertSoundConfig | null {
  if (typeof window === 'undefined') return memoryAlertSoundConfig;
  try {
    const raw = window.localStorage.getItem(ALERT_SOUND_STORAGE_KEY);
    if (!raw) return memoryAlertSoundConfig;
    const parsed = JSON.parse(raw) as Partial<AlertSoundConfig>;
    const normalized = normalizeAlertSoundConfig(parsed);
    memoryAlertSoundConfig = normalized;
    return normalized;
  } catch {
    return memoryAlertSoundConfig;
  }
}

export function getCachedAlertSoundConfig(): AlertSoundConfig | null {
  return readCachedAlertSoundConfig();
}

function writeCachedAlertSoundConfig(config: AlertSoundConfig): void {
  memoryAlertSoundConfig = config;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ALERT_SOUND_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export async function getAlertSoundConfig(): Promise<AlertSoundConfig> {
  if (inFlightSoundConfigPromise) {
    return inFlightSoundConfigPromise;
  }

  const cached = readCachedAlertSoundConfig();

  if (isDemoMode()) {
    const resolved = cached || { ...DEFAULT_ALERT_SOUND_CONFIG };
    memoryAlertSoundConfig = resolved;
    return resolved;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    const resolved = cached || { ...DEFAULT_ALERT_SOUND_CONFIG };
    memoryAlertSoundConfig = resolved;
    return resolved;
  }

  inFlightSoundConfigPromise = (async () => {
    try {
      if (cached) {
        const { data: meta, error: metaError } = await supabase
          .from('app_settings')
          .select('updated_at')
          .eq('key', 'driver_alert_sound')
          .maybeSingle();

        if (
          !metaError &&
          meta &&
          isSameTimestamp(meta.updated_at, cached.updated_at)
        ) {
          memoryAlertSoundConfig = cached;
          return cached;
        }
      }

      const { data, error } = await supabase
        .from('app_settings')
        .select('value, updated_at')
        .eq('key', 'driver_alert_sound')
        .maybeSingle();

      if (error || !data) {
        const fallback = cached || { ...DEFAULT_ALERT_SOUND_CONFIG };
        memoryAlertSoundConfig = fallback;
        return fallback;
      }

      const row = data as {
        value?: Partial<AlertSoundConfig> | null;
        updated_at?: string;
      };
      const normalized = normalizeAlertSoundConfig({
        ...(row.value || {}),
        updated_at: row.updated_at || row.value?.updated_at,
      });
      writeCachedAlertSoundConfig(normalized);
      return normalized;
    } catch {
      const fallback = cached || { ...DEFAULT_ALERT_SOUND_CONFIG };
      memoryAlertSoundConfig = fallback;
      return fallback;
    } finally {
      inFlightSoundConfigPromise = null;
    }
  })();

  return inFlightSoundConfigPromise;
}

export async function saveAlertSoundConfig(
  config: AlertSoundConfig
): Promise<AlertSoundConfig> {
  if (
    config.custom_audio_data_url &&
    config.custom_audio_data_url.length > 600_000
  ) {
    throw new Error(
      'El archivo de audio supera el máximo permitido (400 KB). Usa un audio más corto.'
    );
  }

  const nowIso = new Date().toISOString();
  const normalized = normalizeAlertSoundConfig({
    ...config,
    updated_at: nowIso,
  });

  if (isDemoMode()) {
    writeCachedAlertSoundConfig(normalized);
    notifyRealtimeSubscribers();
    return normalized;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Cliente Supabase no disponible.');
  }

  const { error } = await supabase.from('app_settings').upsert(
    {
      key: 'driver_alert_sound',
      value: normalized,
      updated_at: nowIso,
    },
    { onConflict: 'key' }
  );

  if (error) {
    const code = (error as { code?: string }).code || '';
    const msg = error.message || '';
    if (
      code === '42P01' ||
      code === 'PGRST205' ||
      msg.includes('app_settings')
    ) {
      throw new Error(
        'Falta crear la tabla app_settings en Supabase. Ejecuta el archivo supabase/migration_alert_sound.sql en el SQL Editor de Supabase y vuelve a intentar.'
      );
    }
    throw new Error(msg || 'No se pudo guardar la configuración de sonido.');
  }

  writeCachedAlertSoundConfig(normalized);
  notifyRealtimeSubscribers();
  return normalized;
}

let memoryInactivityConfig: InactivityDisconnectConfig | null = null;
let memoryDriverActivityMap: DriverActivityMap | null = null;

function normalizeInactivityConfig(
  raw?: Partial<InactivityDisconnectConfig> | null,
  updatedAt?: string | null
): InactivityDisconnectConfig {
  const rawMinutes = Number(raw?.timeout_minutes ?? 120);
  const timeoutMinutes = Number.isFinite(rawMinutes)
    ? Math.min(720, Math.max(5, Math.round(rawMinutes)))
    : 120;
  return {
    auto_enabled: raw?.auto_enabled !== false,
    timeout_minutes: timeoutMinutes,
    updated_at:
      updatedAt || raw?.updated_at || DEFAULT_INACTIVITY_CONFIG.updated_at,
  };
}

function readCachedInactivityConfig(): InactivityDisconnectConfig | null {
  if (typeof window === 'undefined') return memoryInactivityConfig;
  try {
    const raw = window.localStorage.getItem(INACTIVITY_CONFIG_STORAGE_KEY);
    if (!raw) return memoryInactivityConfig;
    const parsed = JSON.parse(raw) as Partial<InactivityDisconnectConfig>;
    const normalized = normalizeInactivityConfig(parsed);
    memoryInactivityConfig = normalized;
    return normalized;
  } catch {
    return memoryInactivityConfig;
  }
}

function writeCachedInactivityConfig(config: InactivityDisconnectConfig): void {
  memoryInactivityConfig = config;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      INACTIVITY_CONFIG_STORAGE_KEY,
      JSON.stringify(config)
    );
  } catch {
    // Ignore storage quota errors
  }
}

function normalizeDriverActivityRecord(
  raw?: Partial<DriverActivityRecord> | null
): DriverActivityRecord {
  const reason: DriverDisconnectReason | null =
    raw?.disconnect_reason === 'inactivity' ||
    raw?.disconnect_reason === 'manual_admin'
      ? raw.disconnect_reason
      : null;

  return {
    online_since: typeof raw?.online_since === 'string' ? raw.online_since : null,
    disconnected_at:
      typeof raw?.disconnected_at === 'string' ? raw.disconnected_at : null,
    disconnect_reason: reason,
    disconnect_message:
      typeof raw?.disconnect_message === 'string' ? raw.disconnect_message : null,
  };
}

function normalizeDriverActivityMap(raw: unknown): DriverActivityMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const map: DriverActivityMap = {};
  for (const [id, val] of Object.entries(
    raw as Record<string, Partial<DriverActivityRecord> | null>
  )) {
    if (!id || !val || typeof val !== 'object') continue;
    map[id] = normalizeDriverActivityRecord(val);
  }
  return map;
}

function readCachedDriverActivityMap(): DriverActivityMap {
  if (typeof window === 'undefined') return memoryDriverActivityMap || {};
  try {
    const raw = window.localStorage.getItem(DRIVER_ACTIVITY_STORAGE_KEY);
    if (!raw) return memoryDriverActivityMap || {};
    const normalized = normalizeDriverActivityMap(JSON.parse(raw));
    memoryDriverActivityMap = normalized;
    return normalized;
  } catch {
    return memoryDriverActivityMap || {};
  }
}

function writeCachedDriverActivityMap(map: DriverActivityMap): void {
  memoryDriverActivityMap = map;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      DRIVER_ACTIVITY_STORAGE_KEY,
      JSON.stringify(map)
    );
  } catch {
    // Ignore storage quota errors
  }
}

function buildLocalDisconnectMessage(
  reason: DriverDisconnectReason,
  timeoutMinutes: number
): string {
  if (reason === 'inactivity') {
    const hoursLabel =
      timeoutMinutes % 60 === 0
        ? `${timeoutMinutes / 60} ${timeoutMinutes / 60 === 1 ? 'hora' : 'horas'}`
        : `${timeoutMinutes} minutos`;
    return `Te desconectamos por llevar ${hoursLabel} sin agarrar ningún pedido. Activa el interruptor cuando vuelvas a estar disponible.`;
  }
  return 'La central desconectó tu turno temporalmente. Activa el interruptor cuando estés listo para recibir pedidos.';
}

export function computeDriverIdleMs(
  driverId: string,
  activityRecord: DriverActivityRecord | undefined,
  orders: Order[],
  nowMs: number
): number | null {
  const hasActiveOrder = orders.some(
    (ord) =>
      ord.driver_id === driverId &&
      (ord.status === 'accepted' || ord.status === 'picked_up')
  );
  if (hasActiveOrder) {
    return null;
  }

  const onlineSinceMs = activityRecord?.online_since
    ? Date.parse(activityRecord.online_since)
    : NaN;
  if (!Number.isFinite(onlineSinceMs)) {
    return null;
  }

  let latestOrderMs = 0;
  for (const ord of orders) {
    if (ord.driver_id !== driverId || ord.status === 'cancelled') continue;
    const timestamps = [ord.accepted_at, ord.picked_up_at, ord.delivered_at];
    for (const ts of timestamps) {
      if (!ts) continue;
      const parsed = Date.parse(ts);
      if (Number.isFinite(parsed) && parsed > latestOrderMs) {
        latestOrderMs = parsed;
      }
    }
  }

  return Math.max(0, nowMs - Math.max(onlineSinceMs, latestOrderMs));
}

export async function getInactivityDisconnectConfig(): Promise<InactivityDisconnectConfig> {
  const cached = readCachedInactivityConfig();

  if (isDemoMode()) {
    const resolved = cached || { ...DEFAULT_INACTIVITY_CONFIG };
    memoryInactivityConfig = resolved;
    return resolved;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return cached || { ...DEFAULT_INACTIVITY_CONFIG };
  }

  try {
    const { data, error } = await supabase
      .from('app_settings')
      .select('value, updated_at')
      .eq('key', 'driver_inactivity_config')
      .maybeSingle();

    if (error || !data) {
      return cached || { ...DEFAULT_INACTIVITY_CONFIG };
    }

    const row = data as {
      value?: Partial<InactivityDisconnectConfig> | null;
      updated_at?: string;
    };
    const normalized = normalizeInactivityConfig(row.value, row.updated_at);
    writeCachedInactivityConfig(normalized);
    return normalized;
  } catch {
    return cached || { ...DEFAULT_INACTIVITY_CONFIG };
  }
}

export async function saveInactivityDisconnectConfig(input: {
  auto_enabled: boolean;
  timeout_minutes?: number;
}): Promise<InactivityDisconnectConfig> {
  const nowIso = new Date().toISOString();
  const normalized = normalizeInactivityConfig(
    {
      auto_enabled: input.auto_enabled,
      timeout_minutes: input.timeout_minutes ?? 120,
      updated_at: nowIso,
    },
    nowIso
  );

  if (isDemoMode()) {
    writeCachedInactivityConfig(normalized);
    notifyRealtimeSubscribers();
    return normalized;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Cliente Supabase no disponible.');
  }

  const { error } = await supabase.from('app_settings').upsert(
    {
      key: 'driver_inactivity_config',
      value: normalized,
      updated_at: nowIso,
    },
    { onConflict: 'key' }
  );

  if (error) {
    throw new Error(
      error.message || 'No se pudo guardar la configuración de inactividad.'
    );
  }

  writeCachedInactivityConfig(normalized);
  notifyRealtimeSubscribers();
  return normalized;
}

export async function getDriverActivityMap(): Promise<DriverActivityMap> {
  const cached = readCachedDriverActivityMap();

  if (isDemoMode()) {
    return cached;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return cached;
  }

  try {
    const { data, error } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', 'driver_activity_state')
      .maybeSingle();

    if (error || !data) {
      return cached;
    }

    const row = data as { value?: unknown };
    const normalized = normalizeDriverActivityMap(row.value);
    writeCachedDriverActivityMap(normalized);
    return normalized;
  } catch {
    return cached;
  }
}

export async function getOrderIntegrityMap(): Promise<OrderIntegrityMap> {
  const cached = readCachedOrderIntegrityMap();

  if (isDemoMode()) {
    return cached;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return cached;
  }

  try {
    const { data, error } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', ORDER_INTEGRITY_SETTINGS_KEY)
      .maybeSingle();

    if (error || !data) {
      return cached;
    }

    const row = data as { value?: unknown };
    const normalized = normalizeOrderIntegrityMap(row.value);
    writeCachedOrderIntegrityMap(normalized);
    return normalized;
  } catch {
    return cached;
  }
}

export async function reportDriverActivity(
  action:
    | 'online'
    | 'ensure_online_since'
    | 'offline_self'
    | 'disconnect_inactivity',
  driverId: string
): Promise<DriverActivityMap> {
  const nowIso = new Date().toISOString();

  if (isDemoMode()) {
    const map = { ...readCachedDriverActivityMap() };
    const prev = map[driverId];
    const config =
      readCachedInactivityConfig() || { ...DEFAULT_INACTIVITY_CONFIG };

    if (action === 'online') {
      map[driverId] = {
        online_since: nowIso,
        disconnected_at: prev?.disconnected_at ?? null,
        disconnect_reason: null,
        disconnect_message: null,
      };
    } else if (action === 'ensure_online_since') {
      if (!prev?.online_since) {
        map[driverId] = {
          online_since: nowIso,
          disconnected_at: prev?.disconnected_at ?? null,
          disconnect_reason: null,
          disconnect_message: null,
        };
      }
    } else if (action === 'offline_self') {
      map[driverId] = {
        online_since: null,
        disconnected_at: prev?.disconnected_at ?? null,
        disconnect_reason: null,
        disconnect_message: null,
      };
    } else if (action === 'disconnect_inactivity') {
      const state = readDemoState();
      const target = state.profiles.find((p) => p.id === driverId);
      if (target) {
        target.is_online = false;
      }
      state.offers.forEach((offer) => {
        if (offer.driver_id === driverId && offer.status === 'offered') {
          offer.status = 'expired';
        }
      });
      writeDemoState(state, false);
      map[driverId] = {
        online_since: null,
        disconnected_at: nowIso,
        disconnect_reason: 'inactivity',
        disconnect_message: buildLocalDisconnectMessage(
          'inactivity',
          config.timeout_minutes
        ),
      };
    }

    writeCachedDriverActivityMap(map);
    notifyRealtimeSubscribers();
    return map;
  }

  const supabase = getSupabaseClient();
  if (!supabase) return readCachedDriverActivityMap();

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    return readCachedDriverActivityMap();
  }

  try {
    const response = await fetch('/api/driver/activity', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ action }),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      activityMap?: unknown;
    };

    if (response.ok && payload.activityMap) {
      const normalized = normalizeDriverActivityMap(payload.activityMap);
      writeCachedDriverActivityMap(normalized);
      notifyRealtimeSubscribers();
      return normalized;
    }
  } catch {
    // Ignorar error transitorio de red
  }

  return readCachedDriverActivityMap();
}

export async function disconnectDriverByAdmin(
  driverId: string,
  reason: DriverDisconnectReason = 'manual_admin'
): Promise<void> {
  const nowIso = new Date().toISOString();

  if (isDemoMode()) {
    const state = readDemoState();
    const target = state.profiles.find((p) => p.id === driverId);
    if (!target) throw new Error('Repartidor no encontrado.');

    target.is_online = false;
    state.offers.forEach((offer) => {
      if (offer.driver_id === driverId && offer.status === 'offered') {
        offer.status = 'expired';
      }
    });

    const config =
      readCachedInactivityConfig() || { ...DEFAULT_INACTIVITY_CONFIG };
    const map = { ...readCachedDriverActivityMap() };
    map[driverId] = {
      online_since: null,
      disconnected_at: nowIso,
      disconnect_reason: reason,
      disconnect_message: buildLocalDisconnectMessage(
        reason,
        config.timeout_minutes
      ),
    };

    writeCachedDriverActivityMap(map);
    writeDemoState(state, true);
    return;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
  }

  const response = await fetch('/api/driver/activity', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      action: 'disconnect_manual',
      driverId,
      reason,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    activityMap?: unknown;
  };

  if (!response.ok) {
    throw new Error(
      payload.error || 'No fue posible desconectar al repartidor.'
    );
  }

  if (payload.activityMap) {
    writeCachedDriverActivityMap(
      normalizeDriverActivityMap(payload.activityMap)
    );
  }
  notifyRealtimeSubscribers();
}

export async function checkAndDisconnectInactiveDrivers(
  mode: 'auto' | 'manual_batch'
): Promise<{
  disconnectedIds: string[];
  count: number;
  activityMap: DriverActivityMap;
}> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (isDemoMode()) {
    const state = readDemoState();
    const config =
      readCachedInactivityConfig() || { ...DEFAULT_INACTIVITY_CONFIG };
    const map = { ...readCachedDriverActivityMap() };
    let mapChanged = false;

    for (const prof of state.profiles) {
      if (
        prof.role === 'driver' &&
        prof.is_online &&
        prof.is_active !== false &&
        !map[prof.id]?.online_since
      ) {
        map[prof.id] = {
          online_since: nowIso,
          disconnected_at: map[prof.id]?.disconnected_at ?? null,
          disconnect_reason: null,
          disconnect_message: null,
        };
        mapChanged = true;
      }
    }

    const disconnectedIds: string[] = [];
    if (mode === 'manual_batch' || config.auto_enabled) {
      const timeoutMs = config.timeout_minutes * 60_000;
      for (const prof of state.profiles) {
        if (prof.role !== 'driver' || !prof.is_online || prof.is_active === false) {
          continue;
        }
        const idleMs = computeDriverIdleMs(
          prof.id,
          map[prof.id],
          state.orders,
          nowMs
        );
        if (idleMs !== null && idleMs >= timeoutMs) {
          prof.is_online = false;
          disconnectedIds.push(prof.id);
          map[prof.id] = {
            online_since: null,
            disconnected_at: nowIso,
            disconnect_reason: 'inactivity',
            disconnect_message: buildLocalDisconnectMessage(
              'inactivity',
              config.timeout_minutes
            ),
          };
          mapChanged = true;
        }
      }

      if (disconnectedIds.length > 0) {
        const disconnectedSet = new Set(disconnectedIds);
        state.offers.forEach((offer) => {
          if (disconnectedSet.has(offer.driver_id) && offer.status === 'offered') {
            offer.status = 'expired';
          }
        });
      }
    }

    if (mapChanged) {
      writeCachedDriverActivityMap(map);
    }
    if (disconnectedIds.length > 0) {
      writeDemoState(state, true);
    } else if (mapChanged) {
      notifyRealtimeSubscribers();
    }

    return {
      disconnectedIds,
      count: disconnectedIds.length,
      activityMap: map,
    };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      disconnectedIds: [],
      count: 0,
      activityMap: readCachedDriverActivityMap(),
    };
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    return {
      disconnectedIds: [],
      count: 0,
      activityMap: readCachedDriverActivityMap(),
    };
  }

  const response = await fetch('/api/driver/activity', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      action:
        mode === 'manual_batch' ? 'disconnect_inactive_batch' : 'check_inactive',
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    disconnectedIds?: string[];
    count?: number;
    activityMap?: unknown;
  };

  if (!response.ok) {
    throw new Error(
      payload.error || 'No fue posible verificar repartidores inactivos.'
    );
  }

  const normalizedMap = payload.activityMap
    ? normalizeDriverActivityMap(payload.activityMap)
    : readCachedDriverActivityMap();
  writeCachedDriverActivityMap(normalizedMap);

  const count = Number(payload.count || 0);
  if (count > 0) {
    notifyRealtimeSubscribers();
  }

  return {
    disconnectedIds: Array.isArray(payload.disconnectedIds)
      ? payload.disconnectedIds
      : [],
    count,
    activityMap: normalizedMap,
  };
}

export async function getDriverEmailsForAdmin(): Promise<Record<string, string>> {
  if (isDemoMode()) {
    const state = readDemoState();
    const map: Record<string, string> = {};
    for (const p of state.profiles) {
      if (p.role === 'driver' && p.email) {
        map[p.id] = p.email;
      }
    }
    return map;
  }

  const supabase = getSupabaseClient();
  if (!supabase) return {};

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) return {};

  try {
    const response = await fetch('/api/admin/drivers', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!response.ok) return {};
    const payload = (await response.json().catch(() => ({}))) as {
      emailsById?: Record<string, string>;
    };
    return payload.emailsById && typeof payload.emailsById === 'object'
      ? payload.emailsById
      : {};
  } catch {
    return {};
  }
}

export async function updateDriverCredentials(input: {
  driverId: string;
  email?: string;
  password?: string;
}): Promise<{ driverId: string; email: string | null }> {
  if (isDemoMode()) {
    const state = readDemoState();
    const target = state.profiles.find((p) => p.id === input.driverId);
    if (!target) throw new Error('Repartidor no encontrado.');
    if (input.email && input.email.trim()) {
      target.email = input.email.trim().toLowerCase();
    }
    writeDemoState(state, true);
    return { driverId: target.id, email: target.email ?? null };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Cliente Supabase no disponible.');

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
  }

  const response = await fetch('/api/admin/drivers', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      driverId: input.driverId,
      email: input.email?.trim() || undefined,
      password: input.password || undefined,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    driverId?: string;
    email?: string | null;
  };

  if (!response.ok) {
    throw new Error(
      payload.error || 'No fue posible actualizar correo o contraseña.'
    );
  }

  notifyRealtimeSubscribers();
  return {
    driverId: payload.driverId || input.driverId,
    email: payload.email ?? null,
  };
}

export function subscribeRealtime(callback: () => void): () => void {
  localSubscribers.add(callback);
  getBroadcastChannel();
  ensureStorageListener();

  if (isDemoMode()) {
    return () => {
      localSubscribers.delete(callback);
    };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return () => {
      localSubscribers.delete(callback);
    };
  }

  const channelSuffix = Math.random().toString(36).slice(2, 8);

  const channel = supabase
    .channel(`domicentral-live-${channelSuffix}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'orders' },
      () => callback()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'profiles' },
      () => callback()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'order_offers' },
      () => callback()
    )
    .subscribe();

  const settingsChannel = supabase
    .channel(`domicentral-settings-${channelSuffix}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'app_settings' },
      () => callback()
    )
    .subscribe();

  return () => {
    localSubscribers.delete(callback);
    void supabase.removeChannel(channel);
    void supabase.removeChannel(settingsChannel);
  };
}
