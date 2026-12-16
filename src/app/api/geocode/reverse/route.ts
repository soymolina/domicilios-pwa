import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { hasSupabaseEnv } from '@/lib/supabase';

const GEOCODE_RATE_WINDOW_MS = 60_000;
const GEOCODE_RATE_MAX_REQUESTS = 45;
const geocodeRateBuckets = new Map<string, number[]>();

function isGeocodeRateLimited(key: string): boolean {
  const now = Date.now();
  const cutoff = now - GEOCODE_RATE_WINDOW_MS;

  if (geocodeRateBuckets.size > 500) {
    for (const [k, timestamps] of geocodeRateBuckets.entries()) {
      const fresh = timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        geocodeRateBuckets.delete(k);
      } else {
        geocodeRateBuckets.set(k, fresh);
      }
    }
  }

  const prev = geocodeRateBuckets.get(key) || [];
  const recent = prev.filter((t) => t > cutoff);
  if (recent.length >= GEOCODE_RATE_MAX_REQUESTS) {
    geocodeRateBuckets.set(key, recent);
    return true;
  }
  recent.push(now);
  geocodeRateBuckets.set(key, recent);
  return false;
}

interface NominatimAddress {
  road?: string;
  pedestrian?: string;
  footway?: string;
  path?: string;
  house_number?: string;
  neighbourhood?: string;
  suburb?: string;
  quarter?: string;
  residential?: string;
  city_district?: string;
  amenity?: string;
  shop?: string;
  building?: string;
}

interface NominatimResponse {
  name?: string;
  display_name?: string;
  address?: NominatimAddress;
}

function formatColombianAddress(
  data: NominatimResponse | null,
  lat: number,
  lng: number
): string {
  const fallback = `Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
  if (!data) return fallback;

  const addr = data.address;
  if (!addr) {
    if (data.display_name) {
      const parts = data.display_name
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        return parts.slice(0, 2).join(', ');
      }
    }
    return fallback;
  }

  const road = addr.road || addr.pedestrian || addr.footway || addr.path || '';
  const streetPart =
    road && addr.house_number
      ? `${road} # ${addr.house_number}`
      : road;

  const placeName =
    data.name || addr.amenity || addr.shop || addr.building || '';
  const distinctPlace =
    placeName &&
    placeName.toLowerCase() !== road.toLowerCase() &&
    !streetPart.toLowerCase().includes(placeName.toLowerCase())
      ? placeName
      : '';

  const neighborhood =
    addr.neighbourhood ||
    addr.quarter ||
    addr.suburb ||
    addr.residential ||
    addr.city_district ||
    '';

  const segments: string[] = [];
  if (streetPart) segments.push(streetPart);
  if (distinctPlace) segments.push(distinctPlace);
  if (
    neighborhood &&
    !segments.some((s) => s.toLowerCase().includes(neighborhood.toLowerCase()))
  ) {
    segments.push(neighborhood);
  }

  if (segments.length > 0) {
    return segments.join(', ');
  }

  if (data.display_name) {
    const parts = data.display_name
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      return parts.slice(0, 2).join(', ');
    }
  }

  return fallback;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const lat = Number(searchParams.get('lat'));
  const lng = Number(searchParams.get('lng'));

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return NextResponse.json(
      { error: 'Coordenadas lat y lng inválidas.' },
      { status: 400 }
    );
  }

  let rateKey = `ip:${
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'demo-local'
  }`;

  if (hasSupabaseEnv) {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || '';
    const supabaseAnonKey =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || '';

    if (!supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json(
        { error: 'Supabase no está configurado en el servidor.' },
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

    const authedClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userErr } =
      await authedClient.auth.getUser(token);
    if (userErr || !userData.user) {
      return NextResponse.json(
        { error: 'Tu sesión expiró. Vuelve a iniciar sesión.' },
        { status: 401 }
      );
    }

    const { data: callerProfile, error: callerErr } = await authedClient
      .from('profiles')
      .select('is_active')
      .eq('id', userData.user.id)
      .maybeSingle();

    if (callerErr || !callerProfile || callerProfile.is_active === false) {
      return NextResponse.json(
        { error: 'Cuenta no autorizada o suspendida.' },
        { status: 403 }
      );
    }

    rateKey = userData.user.id;
  }

  if (isGeocodeRateLimited(rateKey)) {
    return NextResponse.json(
      {
        error:
          'Demasiadas consultas de geocodificación. Intenta en unos segundos.',
      },
      { status: 429 }
    );
  }

  const fallback = `Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      String(lat)
    )}&lon=${encodeURIComponent(
      String(lng)
    )}&zoom=18&addressdetails=1&accept-language=es`;

    const res = await fetch(url, {
      headers: {
        'User-Agent': 'MensajeriaNexa/1.0 (Valledupar Dispatch)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(5000),
      cache: 'no-store',
    });

    if (!res.ok) {
      return NextResponse.json({ address: fallback });
    }

    const data = (await res.json()) as NominatimResponse;
    const address = formatColombianAddress(data, lat, lng);
    return NextResponse.json({ address });
  } catch {
    return NextResponse.json({ address: fallback });
  }
}
