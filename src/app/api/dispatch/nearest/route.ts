import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { hasSupabaseEnv } from '@/lib/supabase';
import { rankNearestAvailableDrivers } from '@/lib/geo';
import type { DispatchAlert, Order, OrderOffer, Profile } from '@/types/database';

const OFFER_DURATION_MS = 30_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 90;

const dispatchRateBuckets = new Map<string, number[]>();

function isDispatchRateLimited(key: string): boolean {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  if (dispatchRateBuckets.size > 500) {
    for (const [k, timestamps] of dispatchRateBuckets.entries()) {
      const fresh = timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        dispatchRateBuckets.delete(k);
      } else {
        dispatchRateBuckets.set(k, fresh);
      }
    }
  }

  const prev = dispatchRateBuckets.get(key) || [];
  const recent = prev.filter((t) => t > cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    dispatchRateBuckets.set(key, recent);
    return true;
  }
  recent.push(now);
  dispatchRateBuckets.set(key, recent);
  return false;
}

interface DispatchRequestBody {
  action?: 'dispatch_order' | 'tick' | 'reject';
  orderId?: string;
  offerId?: string;
}

export async function GET() {
  return NextResponse.json({ ok: true });
}

export async function POST(request: Request) {
  let body: DispatchRequestBody = {};
  try {
    body = (await request.json()) as DispatchRequestBody;
  } catch {
    body = {};
  }

  if (!hasSupabaseEnv) {
    return NextResponse.json({
      ok: true,
      mode: 'demo',
      message:
        'Modo Demo activo: la rotación Haversine de 30 segundos se sincroniza localmente con BroadcastChannel.',
      alerts: [] as DispatchAlert[],
    });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || '';
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return NextResponse.json(
      { ok: false, error: 'Supabase no está configurado completamente en el servidor.' },
      { status: 500 }
    );
  }

  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return NextResponse.json(
      { ok: false, error: 'Sesión no autorizada.' },
      { status: 401 }
    );
  }

  const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await anonClient.auth.getUser(token);
  if (userErr || !userData.user) {
    return NextResponse.json(
      { ok: false, error: 'Tu sesión expiró. Vuelve a iniciar sesión.' },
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

  if (callerErr || !callerProfile || callerProfile.is_active === false) {
    return NextResponse.json(
      { ok: false, error: 'Cuenta no autorizada o suspendida.' },
      { status: 403 }
    );
  }

  if (isDispatchRateLimited(callerProfile.id)) {
    return NextResponse.json(
      { ok: false, error: 'Demasiadas solicitudes al motor de despacho.' },
      { status: 429 }
    );
  }

  if (body.action === 'dispatch_order' && callerProfile.role !== 'admin') {
    return NextResponse.json(
      { ok: false, error: 'Solo los administradores pueden despachar pedidos.' },
      { status: 403 }
    );
  }

  if (body.action === 'reject' && (!body.offerId || !body.offerId.trim())) {
    return NextResponse.json(
      { ok: false, error: 'Falta identificar la oferta a rechazar.' },
      { status: 400 }
    );
  }

  try {
    const nowIso = new Date().toISOString();

    // Si es un rechazo explícito de oferta, marcarla como rechazada validando pertenencia
    if (body.action === 'reject' && body.offerId) {
      let rejectQuery = adminClient
        .from('order_offers')
        .update({ status: 'rejected' })
        .eq('id', body.offerId.trim())
        .eq('status', 'offered');

      if (callerProfile.role !== 'admin') {
        rejectQuery = rejectQuery.eq('driver_id', callerProfile.id);
      }

      await rejectQuery;
    }

    // 1. Marcar como expiradas todas las ofertas vencidas
    await adminClient
      .from('order_offers')
      .update({ status: 'expired' })
      .eq('status', 'offered')
      .lte('expires_at', nowIso);

    // 2. Consultar pedidos pendientes en modo 'nearest'
    let ordersQuery = adminClient
      .from('orders')
      .select('*')
      .eq('status', 'pending')
      .eq('dispatch_mode', 'nearest');

    if (body.orderId && callerProfile.role === 'admin') {
      ordersQuery = ordersQuery.eq('id', body.orderId);
    }

    const [
      { data: nearestOrders, error: nearestErr },
      { data: activeOrders },
      { data: profiles },
      { data: allOffers },
    ] = await Promise.all([
      ordersQuery,
      adminClient
        .from('orders')
        .select('*')
        .in('status', ['pending', 'accepted', 'picked_up']),
      adminClient.from('profiles').select('*').eq('role', 'driver'),
      adminClient.from('order_offers').select('*'),
    ]);

    if (nearestErr) {
      return NextResponse.json(
        { ok: false, error: nearestErr.message },
        { status: 500 }
      );
    }

    const typedNearest = (nearestOrders || []) as Order[];
    const typedActiveOrders = (activeOrders || []) as Order[];
    const typedProfiles = (profiles || []) as Profile[];
    const typedOffers = (allOffers || []) as OrderOffer[];

    const generatedAlerts: DispatchAlert[] = [];
    const createdOffers: OrderOffer[] = [];

    for (const order of typedNearest) {
      const orderOffers = typedOffers.filter((o) => o.order_id === order.id);
      const stillActiveOffer = orderOffers.find(
        (o) =>
          o.status === 'offered' &&
          new Date(o.expires_at).getTime() > Date.now()
      );

      if (stillActiveOffer) {
        continue;
      }

      if (order.pickup_lat === null || order.pickup_lng === null) {
        await adminClient
          .from('orders')
          .update({ dispatch_mode: 'first_come' })
          .eq('id', order.id);

        generatedAlerts.push({
          id: `alert-${order.id}-${Date.now()}`,
          order_id: order.id,
          order_code: order.order_code,
          message: `El pedido ${order.order_code} no tenía coordenadas de recogida y pasó automáticamente a modo Libre.`,
          created_at: new Date().toISOString(),
        });
        continue;
      }

      const triedDriverIds = orderOffers.map((o) => o.driver_id);
      const candidates = rankNearestAvailableDrivers(
        order.pickup_lat,
        order.pickup_lng,
        typedProfiles,
        typedActiveOrders,
        triedDriverIds
      );

      if (candidates.length === 0) {
        await adminClient
          .from('orders')
          .update({ dispatch_mode: 'first_come' })
          .eq('id', order.id);

        generatedAlerts.push({
          id: `alert-${order.id}-${Date.now()}`,
          order_id: order.id,
          order_code: order.order_code,
          message: `Ningún repartidor cercano aceptó el pedido ${order.order_code} tras rondas de 30s. Se liberó a todos los repartidores conectados.`,
          created_at: new Date().toISOString(),
        });
        continue;
      }

      const nextBest = candidates[0];
      const expiresAt = new Date(Date.now() + OFFER_DURATION_MS).toISOString();

      const { data: insertedOffer } = await adminClient
        .from('order_offers')
        .insert({
          order_id: order.id,
          driver_id: nextBest.driver.id,
          status: 'offered',
          expires_at: expiresAt,
        })
        .select('*')
        .single();

      if (insertedOffer) {
        createdOffers.push(insertedOffer as OrderOffer);
      }
    }

    return NextResponse.json({
      ok: true,
      mode: 'supabase',
      createdOffers,
      alerts: generatedAlerts,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Error interno en despacho Haversine';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
