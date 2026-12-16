import { NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  Order,
  OrderIntegrityMap,
  OrderIntegrityRecord,
  OrderStepAudit,
} from '@/types/database';
import {
  evaluateDriverStepGate,
  normalizeOrderIntegrityMap,
  ORDER_INTEGRITY_SETTINGS_KEY,
} from '@/lib/orderIntegrity';

const MAX_AUDIT_RECORDS = 400;

interface StatusRequestBody {
  orderId?: string;
  status?: 'picked_up' | 'delivered';
  driverLat?: number | null;
  driverLng?: number | null;
  gpsAccuracy?: number | null;
  gpsSimulated?: boolean;
  forceByAdmin?: boolean;
}

function parseFiniteInRange(
  value: unknown,
  min: number,
  max: number
): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  if (value < min || value > max) {
    return null;
  }
  return value;
}

function pruneIntegrityMap(map: OrderIntegrityMap): OrderIntegrityMap {
  const entries = Object.entries(map);
  if (entries.length <= MAX_AUDIT_RECORDS) {
    return map;
  }

  entries.sort(([, a], [, b]) => {
    const tA = Date.parse(a.updated_at || '') || 0;
    const tB = Date.parse(b.updated_at || '') || 0;
    return tB - tA;
  });

  const pruned: OrderIntegrityMap = {};
  for (const [key, val] of entries.slice(0, MAX_AUDIT_RECORDS)) {
    pruned[key] = val;
  }
  return pruned;
}

async function readOrderIntegrityMap(
  adminClient: SupabaseClient
): Promise<OrderIntegrityMap> {
  const { data } = await adminClient
    .from('app_settings')
    .select('value')
    .eq('key', ORDER_INTEGRITY_SETTINGS_KEY)
    .maybeSingle();

  if (!data) {
    return {};
  }

  const row = data as { value?: unknown };
  return normalizeOrderIntegrityMap(row.value);
}

async function saveOrderIntegrityMap(
  adminClient: SupabaseClient,
  integrityMap: OrderIntegrityMap,
  nowIso: string
): Promise<void> {
  const { error } = await adminClient.from('app_settings').upsert(
    {
      key: ORDER_INTEGRITY_SETTINGS_KEY,
      value: pruneIntegrityMap(integrityMap),
      updated_at: nowIso,
    },
    { onConflict: 'key' }
  );

  if (error) {
    throw new Error(
      error.message || 'No se pudo guardar la auditoría del pedido.'
    );
  }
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
      .select('id, role, is_active, last_lat, last_lng, last_location_at')
      .eq('id', userData.user.id)
      .maybeSingle();

    if (callerErr || !callerProfile) {
      return NextResponse.json(
        { error: 'Perfil de usuario no encontrado.' },
        { status: 403 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as StatusRequestBody;
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    const targetStatus = body.status;

    if (
      !orderId ||
      (targetStatus !== 'picked_up' && targetStatus !== 'delivered')
    ) {
      return NextResponse.json(
        { error: 'Parámetros inválidos para actualizar el pedido.' },
        { status: 400 }
      );
    }

    const { data: orderRow, error: orderErr } = await adminClient
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .maybeSingle();

    if (orderErr || !orderRow) {
      return NextResponse.json(
        { error: 'Pedido no encontrado.' },
        { status: 404 }
      );
    }

    const order = orderRow as Order;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const driverLat = parseFiniteInRange(body.driverLat, -90, 90);
    const driverLng = parseFiniteInRange(body.driverLng, -180, 180);
    const gpsAccuracy =
      typeof body.gpsAccuracy === 'number' &&
      Number.isFinite(body.gpsAccuracy) &&
      body.gpsAccuracy >= 0
        ? Math.round(body.gpsAccuracy)
        : null;
    const gpsSimulated = body.gpsSimulated === true;

    let stepAudit: OrderStepAudit;
    const patch: Record<string, unknown> = { status: targetStatus };

    if (callerProfile.role === 'driver') {
      if (callerProfile.is_active !== true) {
        return NextResponse.json(
          {
            error:
              'Tu cuenta está suspendida por la central. Comunícate para habilitar tu servicio.',
          },
          { status: 403 }
        );
      }

      if (order.driver_id !== callerProfile.id) {
        return NextResponse.json(
          { error: 'No autorizado para modificar un pedido de otro repartidor.' },
          { status: 403 }
        );
      }

      const validTransition =
        (targetStatus === 'picked_up' && order.status === 'accepted') ||
        (targetStatus === 'delivered' && order.status === 'picked_up');

      if (!validTransition) {
        return NextResponse.json(
          { error: 'Transición de estado no permitida para este pedido.' },
          { status: 409 }
        );
      }

      const gate = evaluateDriverStepGate(order, targetStatus, {
        driverLat,
        driverLng,
        gpsSimulated,
        nowMs,
        allowSimulatedGps: false,
      });

      if (!gate.allowed) {
        return NextResponse.json(
          {
            error: gate.message,
            code: gate.blockReason,
            distanceMeters: gate.distanceMeters,
            remainingSeconds: gate.remainingSeconds,
          },
          { status: 422 }
        );
      }

      if (targetStatus === 'picked_up') {
        patch.picked_up_at = nowIso;
      } else {
        patch.delivered_at = nowIso;
      }

      stepAudit = {
        at: nowIso,
        actor_role: 'driver',
        forced_by_admin: false,
        driver_lat: driverLat,
        driver_lng: driverLng,
        distance_to_target_m: gate.distanceMeters,
        gps_simulated: gpsSimulated,
        gps_accuracy_m: gpsAccuracy,
      };
    } else if (
      callerProfile.role === 'admin' &&
      callerProfile.is_active === true
    ) {
      const validAdminTransition =
        (targetStatus === 'picked_up' && order.status === 'accepted') ||
        (targetStatus === 'delivered' &&
          (order.status === 'accepted' || order.status === 'picked_up'));

      if (!validAdminTransition) {
        return NextResponse.json(
          { error: 'El pedido ya fue entregado o cancelado.' },
          { status: 409 }
        );
      }

      if (targetStatus === 'picked_up') {
        patch.picked_up_at = order.picked_up_at || nowIso;
      } else {
        if (!order.picked_up_at) {
          patch.picked_up_at = nowIso;
        }
        patch.delivered_at = nowIso;
      }

      stepAudit = {
        at: nowIso,
        actor_role: 'admin',
        forced_by_admin: true,
        driver_lat: null,
        driver_lng: null,
        distance_to_target_m: null,
        gps_simulated: false,
        gps_accuracy_m: null,
      };
    } else {
      return NextResponse.json(
        { error: 'No tienes permisos para actualizar este pedido.' },
        { status: 403 }
      );
    }

    const { data: updatedOrder, error: updateErr } = await adminClient
      .from('orders')
      .update(patch)
      .eq('id', orderId)
      .eq('status', order.status)
      .select('*')
      .maybeSingle();

    if (updateErr || !updatedOrder) {
      return NextResponse.json(
        {
          error:
            updateErr?.message ||
            'No se pudo actualizar el pedido (estado cambiado recientemente).',
        },
        { status: 409 }
      );
    }

    if (
      callerProfile.role === 'driver' &&
      driverLat !== null &&
      driverLng !== null &&
      !gpsSimulated
    ) {
      await adminClient
        .from('profiles')
        .update({
          last_lat: driverLat,
          last_lng: driverLng,
          last_location_at: nowIso,
        })
        .eq('id', callerProfile.id);
    }

    const integrityMap = await readOrderIntegrityMap(adminClient);
    const prevRecord = integrityMap[orderId];
    const nextRecord: OrderIntegrityRecord = {
      order_id: orderId,
      pickup:
        targetStatus === 'picked_up'
          ? stepAudit
          : prevRecord?.pickup ??
            (callerProfile.role === 'admin' && order.status === 'accepted'
              ? {
                  at: nowIso,
                  actor_role: 'admin',
                  forced_by_admin: true,
                  driver_lat: null,
                  driver_lng: null,
                  distance_to_target_m: null,
                  gps_simulated: false,
                  gps_accuracy_m: null,
                }
              : undefined),
      delivery:
        targetStatus === 'delivered' ? stepAudit : prevRecord?.delivery,
      updated_at: nowIso,
    };

    integrityMap[orderId] = nextRecord;
    await saveOrderIntegrityMap(adminClient, integrityMap, nowIso);

    return NextResponse.json({
      ok: true,
      order: updatedOrder,
      audit: nextRecord,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Error interno al actualizar el pedido.',
      },
      { status: 500 }
    );
  }
}
