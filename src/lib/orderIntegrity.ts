import type {
  Order,
  OrderIntegrityMap,
  OrderIntegrityRecord,
  OrderStepAudit,
} from '@/types/database';

export const GEOFENCE_RADIUS_METERS = 200;
export const MIN_ACCEPT_TO_PICKUP_SECONDS = 15;
export const MIN_SHORT_DELIVERY_SECONDS = 20;
export const ORDER_INTEGRITY_SETTINGS_KEY = 'order_integrity_audit';

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const EARTH_RADIUS_M = 6_371_000;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_M * c);
}

export function formatDistanceMeters(meters: number): string {
  const safe = Math.max(0, Math.round(meters));
  if (safe < 1000) {
    return `${safe} m`;
  }
  return `${(safe / 1000).toFixed(2)} km`;
}

export function formatDurationShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  if (safe < 60) {
    return `${safe}s`;
  }
  if (safe < 3600) {
    const mins = Math.floor(safe / 60);
    const remSec = safe % 60;
    return remSec === 0 ? `${mins}m` : `${mins}m ${remSec}s`;
  }
  const hrs = Math.floor(safe / 3600);
  const remMins = Math.floor((safe % 3600) / 60);
  return `${hrs}h ${remMins}m`;
}

export function getOrderRouteDistanceMeters(
  order: Pick<
    Order,
    'pickup_lat' | 'pickup_lng' | 'delivery_lat' | 'delivery_lng'
  >
): number | null {
  if (
    typeof order.pickup_lat !== 'number' ||
    !Number.isFinite(order.pickup_lat) ||
    typeof order.pickup_lng !== 'number' ||
    !Number.isFinite(order.pickup_lng) ||
    typeof order.delivery_lat !== 'number' ||
    !Number.isFinite(order.delivery_lat) ||
    typeof order.delivery_lng !== 'number' ||
    !Number.isFinite(order.delivery_lng)
  ) {
    return null;
  }

  return haversineDistanceMeters(
    order.pickup_lat,
    order.pickup_lng,
    order.delivery_lat,
    order.delivery_lng
  );
}

export function getMinDeliverySeconds(
  order: Pick<
    Order,
    'pickup_lat' | 'pickup_lng' | 'delivery_lat' | 'delivery_lng'
  >
): number {
  const routeMeters = getOrderRouteDistanceMeters(order);
  if (routeMeters === null) {
    return 30;
  }
  if (routeMeters < 300) {
    return MIN_SHORT_DELIVERY_SECONDS;
  }
  return Math.min(120, Math.max(30, Math.round(routeMeters / 25)));
}

export type DriverGateBlockReason =
  | 'gps_checking'
  | 'gps_required'
  | 'out_of_geofence'
  | 'too_fast';

export interface DriverStepGateEvaluation {
  allowed: boolean;
  blockReason: DriverGateBlockReason | null;
  message: string;
  lockedLabel: string;
  distanceMeters: number | null;
  targetHasCoords: boolean;
  remainingSeconds: number;
}

export interface EvaluateDriverStepGateContext {
  driverLat: number | null;
  driverLng: number | null;
  gpsSimulated: boolean;
  gpsChecking?: boolean;
  nowMs?: number;
  allowSimulatedGps?: boolean;
}

export function evaluateDriverStepGate(
  order: Pick<
    Order,
    | 'pickup_lat'
    | 'pickup_lng'
    | 'delivery_lat'
    | 'delivery_lng'
    | 'accepted_at'
    | 'picked_up_at'
    | 'created_at'
  >,
  targetStatus: 'picked_up' | 'delivered',
  ctx: EvaluateDriverStepGateContext
): DriverStepGateEvaluation {
  const isPickup = targetStatus === 'picked_up';
  const stepLabel = isPickup ? 'recogida' : 'entrega';
  const targetLat = isPickup ? order.pickup_lat : order.delivery_lat;
  const targetLng = isPickup ? order.pickup_lng : order.delivery_lng;

  const targetHasCoords =
    typeof targetLat === 'number' &&
    Number.isFinite(targetLat) &&
    typeof targetLng === 'number' &&
    Number.isFinite(targetLng);

  const driverHasCoords =
    typeof ctx.driverLat === 'number' &&
    Number.isFinite(ctx.driverLat) &&
    typeof ctx.driverLng === 'number' &&
    Number.isFinite(ctx.driverLng);

  const distanceMeters =
    targetHasCoords && driverHasCoords
      ? haversineDistanceMeters(
          ctx.driverLat as number,
          ctx.driverLng as number,
          targetLat as number,
          targetLng as number
        )
      : null;

  const nowMs =
    typeof ctx.nowMs === 'number' && Number.isFinite(ctx.nowMs)
      ? ctx.nowMs
      : Date.now();

  const refTimestamp = isPickup
    ? order.accepted_at || order.created_at
    : order.picked_up_at || order.accepted_at || order.created_at;
  const refMs = refTimestamp ? Date.parse(refTimestamp) : NaN;
  const minRequiredSeconds = isPickup
    ? MIN_ACCEPT_TO_PICKUP_SECONDS
    : getMinDeliverySeconds(order);

  const remainingSeconds = Number.isFinite(refMs)
    ? Math.max(0, Math.ceil(minRequiredSeconds - (nowMs - refMs) / 1000))
    : 0;

  if (targetHasCoords) {
    if (ctx.gpsChecking) {
      return {
        allowed: false,
        blockReason: 'gps_checking',
        message: 'Verificando señal GPS...',
        lockedLabel: 'Verificando señal GPS...',
        distanceMeters,
        targetHasCoords,
        remainingSeconds,
      };
    }

    if (
      !driverHasCoords ||
      (!ctx.allowSimulatedGps && ctx.gpsSimulated)
    ) {
      return {
        allowed: false,
        blockReason: 'gps_required',
        message: 'Activa tu GPS real para confirmar.',
        lockedLabel: 'Activa tu GPS real',
        distanceMeters,
        targetHasCoords,
        remainingSeconds,
      };
    }

    if (
      distanceMeters !== null &&
      distanceMeters > GEOFENCE_RADIUS_METERS
    ) {
      const distText = formatDistanceMeters(distanceMeters);
      return {
        allowed: false,
        blockReason: 'out_of_geofence',
        message: `Aún estás a ${distText} del punto de ${stepLabel}. Acércate a menos de ${GEOFENCE_RADIUS_METERS} m para confirmar.`,
        lockedLabel: `A ${distText} · Acércate a < ${GEOFENCE_RADIUS_METERS} m`,
        distanceMeters,
        targetHasCoords,
        remainingSeconds,
      };
    }
  }

  if (remainingSeconds > 0) {
    return {
      allowed: false,
      blockReason: 'too_fast',
      message: `Espera ${remainingSeconds}s antes de confirmar ${stepLabel}.`,
      lockedLabel: `Disponible en ${remainingSeconds}s`,
      distanceMeters,
      targetHasCoords,
      remainingSeconds,
    };
  }

  return {
    allowed: true,
    blockReason: null,
    message: '',
    lockedLabel: '',
    distanceMeters,
    targetHasCoords,
    remainingSeconds: 0,
  };
}

function normalizeStepAudit(raw: unknown): OrderStepAudit | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.at !== 'string' || !obj.at) {
    return undefined;
  }

  return {
    at: obj.at,
    actor_role: obj.actor_role === 'admin' ? 'admin' : 'driver',
    forced_by_admin: obj.forced_by_admin === true,
    driver_lat:
      typeof obj.driver_lat === 'number' && Number.isFinite(obj.driver_lat)
        ? obj.driver_lat
        : null,
    driver_lng:
      typeof obj.driver_lng === 'number' && Number.isFinite(obj.driver_lng)
        ? obj.driver_lng
        : null,
    distance_to_target_m:
      typeof obj.distance_to_target_m === 'number' &&
      Number.isFinite(obj.distance_to_target_m)
        ? Math.max(0, Math.round(obj.distance_to_target_m))
        : null,
    gps_simulated: obj.gps_simulated === true,
    gps_accuracy_m:
      typeof obj.gps_accuracy_m === 'number' &&
      Number.isFinite(obj.gps_accuracy_m)
        ? Math.max(0, Math.round(obj.gps_accuracy_m))
        : null,
  };
}

export function normalizeOrderIntegrityMap(raw: unknown): OrderIntegrityMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }

  const result: OrderIntegrityMap = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || !value || typeof value !== 'object' || Array.isArray(value)) {
      continue;
    }
    const obj = value as Record<string, unknown>;
    const orderId =
      typeof obj.order_id === 'string' && obj.order_id ? obj.order_id : key;
    const pickup = normalizeStepAudit(obj.pickup);
    const delivery = normalizeStepAudit(obj.delivery);
    const updatedAt =
      typeof obj.updated_at === 'string' && obj.updated_at
        ? obj.updated_at
        : pickup?.at || delivery?.at || '2026-01-01T00:00:00.000Z';

    const record: OrderIntegrityRecord = {
      order_id: orderId,
      updated_at: updatedAt,
    };
    if (pickup) record.pickup = pickup;
    if (delivery) record.delivery = delivery;

    result[orderId] = record;
  }

  return result;
}

export interface OrderSuspicionAnalysis {
  isSuspicious: boolean;
  severity: 'none' | 'warning' | 'high';
  reasons: string[];
  totalDurationSec: number | null;
  pickupDurationSec: number | null;
  transitDurationSec: number | null;
  routeDistanceM: number | null;
  impliedSpeedKmh: number | null;
  forcedByAdmin: boolean;
}

function diffSeconds(startIso: string | null, endIso: string | null): number | null {
  if (!startIso || !endIso) return null;
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  return Math.max(0, Math.round((endMs - startMs) / 1000));
}

export function analyzeOrderSuspicion(
  order: Order,
  audit?: OrderIntegrityRecord | null
): OrderSuspicionAnalysis {
  const totalDurationSec = diffSeconds(order.accepted_at, order.delivered_at);
  const pickupDurationSec = diffSeconds(order.accepted_at, order.picked_up_at);
  const transitDurationSec = diffSeconds(order.picked_up_at, order.delivered_at);
  const routeDistanceM = getOrderRouteDistanceMeters(order);

  const impliedSpeedKmh =
    routeDistanceM !== null &&
    transitDurationSec !== null &&
    transitDurationSec > 0
      ? Math.round(
          ((routeDistanceM / 1000) / (transitDurationSec / 3600)) * 10
        ) / 10
      : null;

  const forcedByAdmin = Boolean(
    audit?.pickup?.forced_by_admin || audit?.delivery?.forced_by_admin
  );

  let severity: 'none' | 'warning' | 'high' = 'none';
  const reasons: string[] = [];

  const addReason = (level: 'warning' | 'high', text: string) => {
    if (!reasons.includes(text)) {
      reasons.push(text);
    }
    if (level === 'high') {
      severity = 'high';
    } else if (severity === 'none') {
      severity = 'warning';
    }
  };

  if (order.status === 'delivered' && !forcedByAdmin) {
    if (
      (routeDistanceM === null || routeDistanceM >= 300) &&
      totalDurationSec !== null &&
      totalDurationSec < 120
    ) {
      addReason(
        'high',
        `Completado en ${formatDurationShort(totalDurationSec)} (menos de 2 min)`
      );
    }

    if (routeDistanceM !== null && transitDurationSec !== null) {
      if (routeDistanceM >= 400 && transitDurationSec < 60) {
        addReason(
          'high',
          `Tramo de ${formatDistanceMeters(routeDistanceM)} marcado en solo ${formatDurationShort(transitDurationSec)}`
        );
      } else if (
        routeDistanceM >= 500 &&
        impliedSpeedKmh !== null &&
        impliedSpeedKmh > 65
      ) {
        addReason(
          'high',
          `Velocidad irreal (~${Math.round(impliedSpeedKmh)} km/h en línea recta)`
        );
      } else if (
        routeDistanceM >= 800 &&
        impliedSpeedKmh !== null &&
        impliedSpeedKmh > 48
      ) {
        addReason(
          'warning',
          `Tramo muy rápido (~${Math.round(impliedSpeedKmh)} km/h en línea recta)`
        );
      }
    }
  }

  const pickupVerifiedByGps = Boolean(
    audit?.pickup &&
      !audit.pickup.gps_simulated &&
      audit.pickup.distance_to_target_m !== null &&
      audit.pickup.distance_to_target_m <= GEOFENCE_RADIUS_METERS
  );

  if (
    (order.status === 'picked_up' || order.status === 'delivered') &&
    pickupDurationSec !== null &&
    pickupDurationSec < 15 &&
    !audit?.pickup?.forced_by_admin &&
    !pickupVerifiedByGps
  ) {
    addReason(
      'warning',
      `Recogida marcada en solo ${formatDurationShort(pickupDurationSec)}`
    );
  }

  if (
    audit?.pickup &&
    !audit.pickup.forced_by_admin &&
    audit.pickup.distance_to_target_m !== null &&
    audit.pickup.distance_to_target_m > GEOFENCE_RADIUS_METERS
  ) {
    addReason(
      'high',
      `Recogida fuera de zona (${formatDistanceMeters(audit.pickup.distance_to_target_m)} del punto)`
    );
  }

  if (
    audit?.delivery &&
    !audit.delivery.forced_by_admin &&
    audit.delivery.distance_to_target_m !== null &&
    audit.delivery.distance_to_target_m > GEOFENCE_RADIUS_METERS
  ) {
    addReason(
      'high',
      `Entrega fuera de zona (${formatDistanceMeters(audit.delivery.distance_to_target_m)} del punto)`
    );
  }

  if (
    (audit?.pickup?.gps_simulated && !audit.pickup.forced_by_admin) ||
    (audit?.delivery?.gps_simulated && !audit.delivery.forced_by_admin)
  ) {
    addReason('warning', 'Confirmado con ubicación simulada (sin GPS real)');
  }

  return {
    isSuspicious: reasons.length > 0,
    severity,
    reasons,
    totalDurationSec,
    pickupDurationSec,
    transitDurationSec,
    routeDistanceM,
    impliedSpeedKmh,
    forcedByAdmin,
  };
}
