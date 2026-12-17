import { NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  DriverActivityMap,
  DriverActivityRecord,
  DriverDisconnectReason,
  InactivityDisconnectConfig,
} from '@/types/database';

const INACTIVITY_CONFIG_KEY = 'driver_inactivity_config';
const DRIVER_ACTIVITY_KEY = 'driver_activity_state';
const DEFAULT_TIMEOUT_MINUTES = 120;

const DEFAULT_INACTIVITY_CONFIG: InactivityDisconnectConfig = {
  auto_enabled: true,
  timeout_minutes: DEFAULT_TIMEOUT_MINUTES,
  updated_at: '2026-01-01T00:00:00.000Z',
};

type ActivityAction =
  | 'online'
  | 'ensure_online_since'
  | 'offline_self'
  | 'disconnect_inactivity'
  | 'disconnect_manual'
  | 'check_inactive'
  | 'disconnect_inactive_batch';

interface ActivityRequestBody {
  action?: ActivityAction;
  driverId?: string;
  reason?: DriverDisconnectReason;
}

interface OrderSlice {
  id: string;
  driver_id: string | null;
  status: string;
  accepted_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
}

interface DriverProfileSlice {
  id: string;
  role: string;
  is_online: boolean;
  is_active: boolean;
}

function normalizeInactivityConfig(
  raw?: Partial<InactivityDisconnectConfig> | null,
  updatedAt?: string | null
): InactivityDisconnectConfig {
  const rawMinutes = Number(raw?.timeout_minutes ?? DEFAULT_TIMEOUT_MINUTES);
  const timeoutMinutes = Number.isFinite(rawMinutes)
    ? Math.min(720, Math.max(5, Math.round(rawMinutes)))
    : DEFAULT_TIMEOUT_MINUTES;
  return {
    auto_enabled: raw?.auto_enabled !== false,
    timeout_minutes: timeoutMinutes,
    updated_at: updatedAt || raw?.updated_at || DEFAULT_INACTIVITY_CONFIG.updated_at,
  };
}

function normalizeActivityRecord(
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

function normalizeActivityMap(raw: unknown): DriverActivityMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const result: DriverActivityMap = {};
  for (const [driverId, value] of Object.entries(
    raw as Record<string, Partial<DriverActivityRecord> | null>
  )) {
    if (!driverId || !value || typeof value !== 'object') continue;
    result[driverId] = normalizeActivityRecord(value);
  }
  return result;
}

async function readInactivityConfig(
  adminClient: SupabaseClient
): Promise<InactivityDisconnectConfig> {
  const { data } = await adminClient
    .from('app_settings')
    .select('value, updated_at')
    .eq('key', INACTIVITY_CONFIG_KEY)
    .maybeSingle();

  if (!data) {
    return { ...DEFAULT_INACTIVITY_CONFIG };
  }

  const row = data as {
    value?: Partial<InactivityDisconnectConfig> | null;
    updated_at?: string;
  };
  return normalizeInactivityConfig(row.value, row.updated_at);
}

async function readDriverActivityMap(
  adminClient: SupabaseClient
): Promise<DriverActivityMap> {
  const { data } = await adminClient
    .from('app_settings')
    .select('value')
    .eq('key', DRIVER_ACTIVITY_KEY)
    .maybeSingle();

  if (!data) {
    return {};
  }

  const row = data as { value?: unknown };
  return normalizeActivityMap(row.value);
}

async function saveDriverActivityMap(
  adminClient: SupabaseClient,
  activityMap: DriverActivityMap,
  nowIso: string
): Promise<void> {
  const { error } = await adminClient.from('app_settings').upsert(
    {
      key: DRIVER_ACTIVITY_KEY,
      value: activityMap,
      updated_at: nowIso,
    },
    { onConflict: 'key' }
  );

  if (error) {
    throw new Error(
      error.message || 'No se pudo guardar el estado de actividad.'
    );
  }
}

async function expireOfferedForDrivers(
  adminClient: SupabaseClient,
  driverIds: string[]
): Promise<void> {
  if (driverIds.length === 0) return;
  await adminClient
    .from('order_offers')
    .update({ status: 'expired' })
    .in('driver_id', driverIds)
    .eq('status', 'offered');
}

function computeIdleStartMs(
  driverId: string,
  activityMap: DriverActivityMap,
  orders: OrderSlice[]
): number | null {
  const onlineSinceIso = activityMap[driverId]?.online_since;
  const onlineSinceMs = onlineSinceIso ? Date.parse(onlineSinceIso) : NaN;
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

  return Math.max(onlineSinceMs, latestOrderMs);
}

function buildDisconnectMessage(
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

export async function POST(request: Request) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || '';
    const supabaseAnonKey =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || '';
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return NextResponse.json(
        { error: 'Supabase no está configurado completamente en el servidor.' },
        { status: 500 }
      );
    }

    const authHeader = request.headers.get('authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return NextResponse.json(
        { error: 'Sesión no autorizada.' },
        { status: 401 }
      );
    }

    const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userErr } = await anonClient.auth.getUser(
      token
    );
    if (userErr || !userData.user) {
      return NextResponse.json(
        { error: 'Tu sesión expiró. Vuelve a iniciar sesión.' },
        { status: 401 }
      );
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: callerProfile, error: callerErr } = await adminClient
      .from('profiles')
      .select('id, role, is_active')
      .eq('id', userData.user.id)
      .maybeSingle();

    if (callerErr || !callerProfile) {
      return NextResponse.json(
        { error: 'Perfil de usuario no encontrado.' },
        { status: 403 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as ActivityRequestBody;
    const action = body.action;
    if (!action) {
      return NextResponse.json(
        { error: 'Falta especificar la acción.' },
        { status: 400 }
      );
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    if (
      action === 'online' ||
      action === 'ensure_online_since' ||
      action === 'offline_self' ||
      action === 'disconnect_inactivity'
    ) {
      if (
        (action === 'online' || action === 'ensure_online_since') &&
        callerProfile.is_active === false
      ) {
        return NextResponse.json(
          {
            error:
              'Tu cuenta está suspendida por la central. Comunícate para habilitar tu servicio.',
          },
          { status: 403 }
        );
      }

      const driverId = callerProfile.id;
      const activityMap = await readDriverActivityMap(adminClient);
      const prev = activityMap[driverId];

      if (action === 'online') {
        activityMap[driverId] = {
          online_since: nowIso,
          disconnected_at: prev?.disconnected_at ?? null,
          disconnect_reason: null,
          disconnect_message: null,
        };
        await saveDriverActivityMap(adminClient, activityMap, nowIso);
        return NextResponse.json({ ok: true, activityMap });
      }

      if (action === 'ensure_online_since') {
        if (!prev?.online_since) {
          activityMap[driverId] = {
            online_since: nowIso,
            disconnected_at: prev?.disconnected_at ?? null,
            disconnect_reason: null,
            disconnect_message: null,
          };
          await saveDriverActivityMap(adminClient, activityMap, nowIso);
        }
        return NextResponse.json({ ok: true, activityMap });
      }

      if (action === 'offline_self') {
        await expireOfferedForDrivers(adminClient, [driverId]);
        activityMap[driverId] = {
          online_since: null,
          disconnected_at: prev?.disconnected_at ?? null,
          disconnect_reason: null,
          disconnect_message: null,
        };
        await saveDriverActivityMap(adminClient, activityMap, nowIso);
        return NextResponse.json({ ok: true, activityMap });
      }

      // action === 'disconnect_inactivity'
      const config = await readInactivityConfig(adminClient);
      const msg = buildDisconnectMessage('inactivity', config.timeout_minutes);
      await adminClient
        .from('profiles')
        .update({ is_online: false })
        .eq('id', driverId);
      await expireOfferedForDrivers(adminClient, [driverId]);

      activityMap[driverId] = {
        online_since: null,
        disconnected_at: nowIso,
        disconnect_reason: 'inactivity',
        disconnect_message: msg,
      };
      await saveDriverActivityMap(adminClient, activityMap, nowIso);
      return NextResponse.json({
        ok: true,
        disconnectedIds: [driverId],
        count: 1,
        activityMap,
        config,
      });
    }

    // Acciones exclusivas de administrador activo
    if (callerProfile.role !== 'admin' || callerProfile.is_active === false) {
      return NextResponse.json(
        { error: 'Solo los administradores activos pueden realizar esta acción.' },
        { status: 403 }
      );
    }

    if (action === 'disconnect_manual') {
      const targetDriverId = body.driverId?.trim() || '';
      if (!targetDriverId) {
        return NextResponse.json(
          { error: 'Falta especificar el repartidor.' },
          { status: 400 }
        );
      }

      const { data: targetDriver, error: targetErr } = await adminClient
        .from('profiles')
        .select('id, role')
        .eq('id', targetDriverId)
        .maybeSingle();

      if (targetErr || !targetDriver || targetDriver.role !== 'driver') {
        return NextResponse.json(
          { error: 'Repartidor no encontrado.' },
          { status: 404 }
        );
      }

      const config = await readInactivityConfig(adminClient);
      const reason: DriverDisconnectReason =
        body.reason === 'inactivity' ? 'inactivity' : 'manual_admin';
      const msg = buildDisconnectMessage(reason, config.timeout_minutes);

      await adminClient
        .from('profiles')
        .update({ is_online: false })
        .eq('id', targetDriverId);
      await expireOfferedForDrivers(adminClient, [targetDriverId]);

      const activityMap = await readDriverActivityMap(adminClient);
      activityMap[targetDriverId] = {
        online_since: null,
        disconnected_at: nowIso,
        disconnect_reason: reason,
        disconnect_message: msg,
      };
      await saveDriverActivityMap(adminClient, activityMap, nowIso);

      return NextResponse.json({
        ok: true,
        disconnectedIds: [targetDriverId],
        count: 1,
        activityMap,
      });
    }

    if (action === 'check_inactive' || action === 'disconnect_inactive_batch') {
      const [config, activityMap, { data: driversData }, { data: ordersData }] =
        await Promise.all([
          readInactivityConfig(adminClient),
          readDriverActivityMap(adminClient),
          adminClient
            .from('profiles')
            .select('id, role, is_online, is_active')
            .eq('role', 'driver'),
          adminClient
            .from('orders')
            .select('id, driver_id, status, accepted_at, picked_up_at, delivered_at')
            .neq('status', 'cancelled'),
        ]);

      const drivers = (driversData || []) as DriverProfileSlice[];
      const orders = (ordersData || []) as OrderSlice[];

      const busyDriverIds = new Set<string>();
      for (const ord of orders) {
        if (
          ord.driver_id &&
          (ord.status === 'accepted' || ord.status === 'picked_up')
        ) {
          busyDriverIds.add(ord.driver_id);
        }
      }

      let mapDirty = false;
      for (const drv of drivers) {
        if (drv.is_online && drv.is_active !== false && !activityMap[drv.id]?.online_since) {
          activityMap[drv.id] = {
            online_since: nowIso,
            disconnected_at: activityMap[drv.id]?.disconnected_at ?? null,
            disconnect_reason: null,
            disconnect_message: null,
          };
          mapDirty = true;
        }
      }

      const disconnectedIds: string[] = [];
      const shouldDisconnect =
        action === 'disconnect_inactive_batch' || config.auto_enabled;

      if (shouldDisconnect) {
        const timeoutMs = config.timeout_minutes * 60_000;
        for (const drv of drivers) {
          if (!drv.is_online || drv.is_active === false) continue;
          if (busyDriverIds.has(drv.id)) continue;

          const idleStartMs = computeIdleStartMs(drv.id, activityMap, orders);
          if (idleStartMs === null) continue;

          if (nowMs - idleStartMs >= timeoutMs) {
            disconnectedIds.push(drv.id);
          }
        }
      }

      if (disconnectedIds.length > 0) {
        await adminClient
          .from('profiles')
          .update({ is_online: false })
          .in('id', disconnectedIds);
        await expireOfferedForDrivers(adminClient, disconnectedIds);

        const msg = buildDisconnectMessage('inactivity', config.timeout_minutes);
        for (const id of disconnectedIds) {
          activityMap[id] = {
            online_since: null,
            disconnected_at: nowIso,
            disconnect_reason: 'inactivity',
            disconnect_message: msg,
          };
        }
        mapDirty = true;
      }

      if (mapDirty) {
        await saveDriverActivityMap(adminClient, activityMap, nowIso);
      }

      return NextResponse.json({
        ok: true,
        disconnectedIds,
        count: disconnectedIds.length,
        activityMap,
        config,
      });
    }

    return NextResponse.json(
      { error: 'Acción no reconocida.' },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Error interno al procesar actividad de repartidores.',
      },
      { status: 500 }
    );
  }
}
