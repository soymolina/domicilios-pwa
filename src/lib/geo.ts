import type { Order, Profile } from '@/types/database';

/** Centro urbano por defecto: Valledupar, Cesar */
export const DEFAULT_CITY_CENTER = {
  lat: 10.4631,
  lng: -73.2532,
};

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Calcula la distancia geodésica en kilómetros entre dos coordenadas usando la fórmula de Haversine.
 */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const EARTH_RADIUS_KM = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Ordena los repartidores conectados, con coordenadas válidas y sin pedido activo
 * del más cercano al más lejano respecto al punto de recogida.
 */
export function rankNearestAvailableDrivers(
  pickupLat: number,
  pickupLng: number,
  profiles: Profile[],
  orders: Order[],
  excludedDriverIds: string[] = []
): Array<{ driver: Profile; distanceKm: number }> {
  const excluded = new Set(excludedDriverIds);
  const busyDriverIds = new Set(
    orders
      .filter(
        (order) =>
          (order.status === 'accepted' || order.status === 'picked_up') &&
          Boolean(order.driver_id)
      )
      .map((order) => order.driver_id as string)
  );

  return profiles
    .filter(
      (profile) =>
        profile.role === 'driver' &&
        profile.is_active !== false &&
        profile.is_online &&
        profile.last_lat !== null &&
        profile.last_lng !== null &&
        Number.isFinite(profile.last_lat) &&
        Number.isFinite(profile.last_lng) &&
        !busyDriverIds.has(profile.id) &&
        !excluded.has(profile.id)
    )
    .map((driver) => ({
      driver,
      distanceKm: haversineDistanceKm(
        pickupLat,
        pickupLng,
        driver.last_lat as number,
        driver.last_lng as number
      ),
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm);
}
