import { NextResponse } from 'next/server';
import { createServerSupabaseClient, hasSupabaseEnv } from '@/lib/supabase';
import { rankNearestAvailableDrivers } from '@/lib/geo';
import type { DispatchAlert, Order, OrderOffer, Profile } from '@/types/database';

const OFFER_DURATION_MS = 25_000;

interface DispatchRequestBody {
  action?: 'dispatch_order' | 'tick' | 'reject';
  orderId?: string;
  offerId?: string;
  driverId?: string;
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    mode: hasSupabaseEnv ? 'supabase' : 'demo',
    offerWindowSeconds: 25,
  });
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
        'Modo Demo activo: la rotación Haversine de 25 segundos se sincroniza localmente con BroadcastChannel.',
      alerts: [] as DispatchAlert[],
    });
  }

  const supabase = createServerSupabaseClient();
  if (!supabase) {
    return NextResponse.json(
      { ok: false, error: 'Cliente Supabase no disponible' },
      { status: 500 }
    );
  }

  try {
    const nowIso = new Date().toISOString();

    // Si es un rechazo explícito de oferta, marcarla como rechazada antes de rotar
    if (body.action === 'reject' && body.offerId) {
      await supabase
        .from('order_offers')
        .update({ status: 'rejected' })
        .eq('id', body.offerId)
        .eq('status', 'offered');
    }

    // 1. Marcar como expiradas todas las ofertas vencidas
    await supabase
      .from('order_offers')
      .update({ status: 'expired' })
      .eq('status', 'offered')
      .lte('expires_at', nowIso);

    // 2. Consultar pedidos pendientes en modo 'nearest'
    let ordersQuery = supabase
      .from('orders')
      .select('*')
      .eq('status', 'pending')
      .eq('dispatch_mode', 'nearest');

    if (body.orderId) {
      ordersQuery = ordersQuery.eq('id', body.orderId);
    }

    const [
      { data: nearestOrders, error: nearestErr },
      { data: activeOrders },
      { data: profiles },
      { data: allOffers },
    ] = await Promise.all([
      ordersQuery,
      supabase
        .from('orders')
        .select('*')
        .in('status', ['pending', 'accepted', 'picked_up']),
      supabase.from('profiles').select('*').eq('role', 'driver'),
      supabase.from('order_offers').select('*'),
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
        await supabase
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
        await supabase
          .from('orders')
          .update({ dispatch_mode: 'first_come' })
          .eq('id', order.id);

        generatedAlerts.push({
          id: `alert-${order.id}-${Date.now()}`,
          order_id: order.id,
          order_code: order.order_code,
          message: `Ningún repartidor cercano aceptó el pedido ${order.order_code} tras rondas de 25s. Se liberó a todos los repartidores conectados.`,
          created_at: new Date().toISOString(),
        });
        continue;
      }

      const nextBest = candidates[0];
      const expiresAt = new Date(Date.now() + OFFER_DURATION_MS).toISOString();

      const { data: insertedOffer } = await supabase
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
