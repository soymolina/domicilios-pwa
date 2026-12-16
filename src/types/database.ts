export type UserRole = 'admin' | 'driver';

export type PaymentMethod = 'efectivo' | 'transferencia' | 'pagado';

export type DispatchMode = 'first_come' | 'nearest';

export type OrderStatus =
  | 'pending'
  | 'accepted'
  | 'picked_up'
  | 'delivered'
  | 'cancelled';

export type OfferStatus = 'offered' | 'rejected' | 'expired' | 'accepted';

export interface Profile {
  id: string;
  full_name: string;
  phone: string | null;
  role: UserRole;
  vehicle_plate: string | null;
  is_online: boolean;
  is_active: boolean;
  last_lat: number | null;
  last_lng: number | null;
  last_location_at: string | null;
  /** Porcentaje de comisión para la central en formato decimal (ej. 0.20 = 20%) */
  commission_rate: number;
  created_at: string;
  email?: string | null;
}

export interface Order {
  id: string;
  order_code: string;
  client_name: string | null;
  client_phone: string | null;
  pickup_address: string;
  pickup_lat: number | null;
  pickup_lng: number | null;
  delivery_address: string;
  delivery_lat: number | null;
  delivery_lng: number | null;
  notes: string | null;
  /** Valor del domicilio en Pesos Colombianos (COP, entero) */
  delivery_fee: number;
  /** Valor en efectivo a recaudar por el producto en COP (entero, 0 si no aplica) */
  cash_to_collect: number;
  payment_method: PaymentMethod;
  dispatch_mode: DispatchMode;
  status: OrderStatus;
  driver_id: string | null;
  created_at: string;
  accepted_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
}

export interface OrderOffer {
  id: string;
  order_id: string;
  driver_id: string;
  status: OfferStatus;
  expires_at: string;
  created_at: string;
}

export interface CreateOrderInput {
  client_name?: string | null;
  client_phone?: string | null;
  pickup_address: string;
  pickup_lat?: number | null;
  pickup_lng?: number | null;
  delivery_address: string;
  delivery_lat?: number | null;
  delivery_lng?: number | null;
  notes?: string | null;
  delivery_fee: number;
  cash_to_collect?: number;
  payment_method: PaymentMethod;
  dispatch_mode?: DispatchMode;
}

export interface CreateDriverInput {
  full_name: string;
  phone?: string | null;
  vehicle_plate?: string | null;
  /** Acepta decimal (0.20) o porcentaje (20), normalizado a decimal 0..1 */
  commission_rate?: number;
  email?: string | null;
  password?: string;
}

export interface CreateAdminInput {
  full_name: string;
  email: string;
  password: string;
  phone?: string | null;
}

export interface AcceptOrderResult {
  success: boolean;
  message: string;
  order?: Order;
}

export interface DispatchAlert {
  id: string;
  order_id: string;
  order_code: string;
  message: string;
  created_at: string;
}

export interface DriverDailySummary {
  driver: Profile;
  delivered_count: number;
  total_delivery_fees: number;
  central_commission: number;
  driver_net_earnings: number;
  total_cash_collected: number;
}

export type AlertSoundPreset =
  | 'classic_bell'
  | 'rappi_chime'
  | 'moto_siren'
  | 'soft_radar'
  | 'custom_audio';

export interface AlertSoundConfig {
  preset: AlertSoundPreset;
  custom_audio_data_url: string | null;
  custom_audio_name: string | null;
  volume: number;
  updated_at: string;
}

export type DriverDisconnectReason = 'inactivity' | 'manual_admin';

export interface InactivityDisconnectConfig {
  auto_enabled: boolean;
  timeout_minutes: number;
  updated_at: string;
}

export interface DriverActivityRecord {
  online_since: string | null;
  disconnected_at: string | null;
  disconnect_reason: DriverDisconnectReason | null;
  disconnect_message: string | null;
}

export type DriverActivityMap = Record<string, DriverActivityRecord>;

export interface OrderStepAudit {
  at: string;
  actor_role: 'driver' | 'admin';
  forced_by_admin: boolean;
  driver_lat: number | null;
  driver_lng: number | null;
  distance_to_target_m: number | null;
  gps_simulated: boolean;
  gps_accuracy_m: number | null;
}

export interface OrderIntegrityRecord {
  order_id: string;
  pickup?: OrderStepAudit;
  delivery?: OrderStepAudit;
  updated_at: string;
}

export type OrderIntegrityMap = Record<string, OrderIntegrityRecord>;
