-- ============================================================================
-- DomiCentral Colombia PWA — Esquema Completo de Base de Datos (Supabase / PostgreSQL)
-- Zona horaria operativa: America/Bogota (UTC-5) | Moneda: COP (enteros sin centavos)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Secuencia legible para códigos de pedido (#1041, #1042, ...)
CREATE SEQUENCE IF NOT EXISTS public.orders_code_seq
  START WITH 1041
  INCREMENT BY 1;

-- ============================================================================
-- 1. TABLA: profiles (Administradores de Central y Repartidores)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text,
  phone text,
  role text NOT NULL DEFAULT 'driver' CHECK (role IN ('admin', 'driver')),
  vehicle_plate text,
  is_online boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  last_lat double precision,
  last_lng double precision,
  last_location_at timestamptz,
  commission_rate numeric(4,2) NOT NULL DEFAULT 0.20 CHECK (commission_rate >= 0 AND commission_rate <= 1),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role_online
  ON public.profiles (role, is_online);

-- Trigger opcional para sincronizar nuevos usuarios de Supabase Auth con public.profiles
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, phone, role, vehicle_plate, commission_rate)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    NEW.raw_user_meta_data->>'phone',
    'driver',
    NEW.raw_user_meta_data->>'vehicle_plate',
    0.20
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Trigger de seguridad: solo un administrador puede cambiar role, commission_rate o is_active
CREATE OR REPLACE FUNCTION public.protect_profile_admin_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_trusted boolean;
BEGIN
  v_is_trusted := (
    auth.role() = 'service_role'
    OR (auth.role() IS NULL AND session_user IN ('postgres', 'supabase_admin'))
    OR public.is_admin()
  );

  IF v_is_trusted THEN
    IF NEW.is_active = false THEN
      NEW.is_online := false;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.commission_rate IS DISTINCT FROM OLD.commission_rate
     OR NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Solo un administrador puede modificar rol, comisión o estado de la cuenta';
  END IF;

  IF OLD.is_active = false AND NEW.is_online = true THEN
    RAISE EXCEPTION 'Tu cuenta está suspendida. Comunícate con la central para habilitarla.';
  END IF;

  IF NEW.last_lat IS NOT NULL THEN
    IF NEW.last_lat = 'NaN'::double precision OR NEW.last_lat < -90 OR NEW.last_lat > 90 THEN
      RAISE EXCEPTION 'Latitud GPS inválida.';
    END IF;
  END IF;

  IF NEW.last_lng IS NOT NULL THEN
    IF NEW.last_lng = 'NaN'::double precision OR NEW.last_lng < -180 OR NEW.last_lng > 180 THEN
      RAISE EXCEPTION 'Longitud GPS inválida.';
    END IF;
  END IF;

  IF NEW.last_lat IS DISTINCT FROM OLD.last_lat
     OR NEW.last_lng IS DISTINCT FROM OLD.last_lng
     OR NEW.last_location_at IS DISTINCT FROM OLD.last_location_at THEN
    NEW.last_location_at := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_admin_fields ON public.profiles;
CREATE TRIGGER trg_protect_profile_admin_fields
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_admin_fields();

-- ============================================================================
-- 2. TABLA: orders (Pedidos / Domicilios)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code text NOT NULL DEFAULT ('#' || nextval('public.orders_code_seq')::text),
  client_name text,
  client_phone text,
  pickup_address text NOT NULL,
  pickup_lat double precision,
  pickup_lng double precision,
  delivery_address text NOT NULL,
  delivery_lat double precision,
  delivery_lng double precision,
  notes text,
  delivery_fee integer NOT NULL CHECK (delivery_fee >= 0),
  cash_to_collect integer NOT NULL DEFAULT 0 CHECK (cash_to_collect >= 0),
  payment_method text NOT NULL DEFAULT 'efectivo' CHECK (payment_method IN ('efectivo', 'transferencia', 'pagado')),
  dispatch_mode text NOT NULL DEFAULT 'first_come' CHECK (dispatch_mode IN ('first_come', 'nearest')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'picked_up', 'delivered', 'cancelled')),
  driver_id UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  picked_up_at timestamptz,
  delivered_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_orders_status_created
  ON public.orders (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_driver_status
  ON public.orders (driver_id, status);

CREATE INDEX IF NOT EXISTS idx_orders_delivered_at
  ON public.orders (delivered_at DESC);

-- Trigger de seguridad: impedir que repartidores alteren tarifas, direcciones o salten estados
CREATE OR REPLACE FUNCTION public.protect_order_driver_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_trusted boolean;
  v_driver_lat double precision;
  v_driver_lng double precision;
  v_target_lat double precision;
  v_target_lng double precision;
  v_cos_val double precision;
  v_distance_m double precision;
BEGIN
  v_is_trusted := (
    auth.role() = 'service_role'
    OR (auth.role() IS NULL AND session_user IN ('postgres', 'supabase_admin'))
    OR public.is_admin()
  );

  IF v_is_trusted THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.order_code IS DISTINCT FROM OLD.order_code
     OR NEW.client_name IS DISTINCT FROM OLD.client_name
     OR NEW.client_phone IS DISTINCT FROM OLD.client_phone
     OR NEW.pickup_address IS DISTINCT FROM OLD.pickup_address
     OR NEW.pickup_lat IS DISTINCT FROM OLD.pickup_lat
     OR NEW.pickup_lng IS DISTINCT FROM OLD.pickup_lng
     OR NEW.delivery_address IS DISTINCT FROM OLD.delivery_address
     OR NEW.delivery_lat IS DISTINCT FROM OLD.delivery_lat
     OR NEW.delivery_lng IS DISTINCT FROM OLD.delivery_lng
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee
     OR NEW.cash_to_collect IS DISTINCT FROM OLD.cash_to_collect
     OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
     OR NEW.dispatch_mode IS DISTINCT FROM OLD.dispatch_mode
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Solo la central puede modificar tarifas, direcciones o datos del pedido.';
  END IF;

  IF current_setting('app.internal_accept_order', true) = 'true'
     AND OLD.status = 'pending'
     AND NEW.status = 'accepted'
     AND NEW.driver_id = auth.uid() THEN
    RETURN NEW;
  END IF;

  IF OLD.driver_id IS DISTINCT FROM auth.uid()
     OR NEW.driver_id IS DISTINCT FROM OLD.driver_id
     OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at THEN
    RAISE EXCEPTION 'No autorizado para reasignar pedidos o alterar fechas.';
  END IF;

  SELECT p.last_lat, p.last_lng
  INTO v_driver_lat, v_driver_lng
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.is_active IS TRUE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tu cuenta está suspendida por la central.';
  END IF;

  IF OLD.status = 'accepted' AND NEW.status = 'picked_up' THEN
    IF EXTRACT(EPOCH FROM (now() - COALESCE(OLD.accepted_at, OLD.created_at))) < 15 THEN
      RAISE EXCEPTION 'Espera al menos 15 segundos antes de confirmar recogida.';
    END IF;
    v_target_lat := OLD.pickup_lat;
    v_target_lng := OLD.pickup_lng;
    IF v_target_lat IS NOT NULL AND v_target_lng IS NOT NULL THEN
      IF v_driver_lat IS NULL OR v_driver_lng IS NULL THEN
        RAISE EXCEPTION 'Activa tu GPS real para confirmar recogida.';
      END IF;
      v_cos_val := LEAST(1.0::double precision, GREATEST(-1.0::double precision,
        sin(radians(v_driver_lat)) * sin(radians(v_target_lat))
        + cos(radians(v_driver_lat)) * cos(radians(v_target_lat)) * cos(radians(v_target_lng - v_driver_lng))
      ));
      v_distance_m := 6371000.0 * acos(v_cos_val);
      IF v_distance_m > 250.0 THEN
        RAISE EXCEPTION 'Debes estar a menos de 250 metros del punto de recogida (% m actuales).', round(v_distance_m);
      END IF;
    END IF;
    NEW.picked_up_at := now();
    NEW.delivered_at := OLD.delivered_at;
    RETURN NEW;
  ELSIF OLD.status = 'picked_up' AND NEW.status = 'delivered' THEN
    IF EXTRACT(EPOCH FROM (now() - COALESCE(OLD.picked_up_at, OLD.accepted_at, OLD.created_at))) < 30 THEN
      RAISE EXCEPTION 'Espera al menos 30 segundos antes de confirmar entrega.';
    END IF;
    v_target_lat := OLD.delivery_lat;
    v_target_lng := OLD.delivery_lng;
    IF v_target_lat IS NOT NULL AND v_target_lng IS NOT NULL THEN
      IF v_driver_lat IS NULL OR v_driver_lng IS NULL THEN
        RAISE EXCEPTION 'Activa tu GPS real para confirmar entrega.';
      END IF;
      v_cos_val := LEAST(1.0::double precision, GREATEST(-1.0::double precision,
        sin(radians(v_driver_lat)) * sin(radians(v_target_lat))
        + cos(radians(v_driver_lat)) * cos(radians(v_target_lat)) * cos(radians(v_target_lng - v_driver_lng))
      ));
      v_distance_m := 6371000.0 * acos(v_cos_val);
      IF v_distance_m > 250.0 THEN
        RAISE EXCEPTION 'Debes estar a menos de 250 metros del punto de entrega (% m actuales).', round(v_distance_m);
      END IF;
    END IF;
    NEW.picked_up_at := OLD.picked_up_at;
    NEW.delivered_at := now();
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Transición de estado no permitida para el repartidor.';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_order_driver_fields ON public.orders;
CREATE TRIGGER trg_protect_order_driver_fields
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.protect_order_driver_fields();

-- ============================================================================
-- 3. TABLA: order_offers (Ofertas secuenciales de 30s para modo "nearest")
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.order_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  driver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'offered' CHECK (status IN ('offered', 'rejected', 'expired', 'accepted')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_offers_order_status
  ON public.order_offers (order_id, status);

CREATE INDEX IF NOT EXISTS idx_order_offers_driver_status
  ON public.order_offers (driver_id, status, expires_at);

-- ============================================================================
-- 4. SEGURIDAD ROW LEVEL SECURITY (RLS)
-- ============================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_offers ENABLE ROW LEVEL SECURITY;

-- Función auxiliar sin recursión para verificar si el usuario autenticado es admin activo
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND is_active IS TRUE
  );
$$;

-- Políticas en profiles
DROP POLICY IF EXISTS "profiles_admin_all" ON public.profiles;
CREATE POLICY "profiles_admin_all"
  ON public.profiles
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "profiles_authenticated_select" ON public.profiles;
DROP POLICY IF EXISTS "profiles_driver_select_own" ON public.profiles;
CREATE POLICY "profiles_driver_select_own"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = auth.uid());

DROP POLICY IF EXISTS "profiles_driver_update_own" ON public.profiles;
CREATE POLICY "profiles_driver_update_own"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- Políticas en orders
DROP POLICY IF EXISTS "orders_admin_all" ON public.orders;
CREATE POLICY "orders_admin_all"
  ON public.orders
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "orders_driver_select_pending_or_own" ON public.orders;
CREATE POLICY "orders_driver_select_pending_or_own"
  ON public.orders
  FOR SELECT
  TO authenticated
  USING (
    driver_id = auth.uid()
    OR (
      status = 'pending'
      AND EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.is_active IS TRUE
          AND p.is_online IS TRUE
      )
      AND (
        dispatch_mode = 'first_come'
        OR EXISTS (
          SELECT 1
          FROM public.order_offers oo
          WHERE oo.order_id = orders.id
            AND oo.driver_id = auth.uid()
            AND oo.status = 'offered'
            AND oo.expires_at > now()
        )
      )
    )
  );

DROP POLICY IF EXISTS "orders_driver_update_own" ON public.orders;
CREATE POLICY "orders_driver_update_own"
  ON public.orders
  FOR UPDATE
  TO authenticated
  USING (driver_id = auth.uid())
  WITH CHECK (driver_id = auth.uid());

-- Políticas en order_offers
DROP POLICY IF EXISTS "order_offers_admin_all" ON public.order_offers;
CREATE POLICY "order_offers_admin_all"
  ON public.order_offers
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "order_offers_driver_select_own" ON public.order_offers;
CREATE POLICY "order_offers_driver_select_own"
  ON public.order_offers
  FOR SELECT
  TO authenticated
  USING (driver_id = auth.uid());

DROP POLICY IF EXISTS "order_offers_driver_update_own" ON public.order_offers;

-- ============================================================================
-- 5. FUNCIÓN RPC ATÓMICA CRÍTICA: accept_order (Control de Concurrencia FOR UPDATE)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.accept_order(
  p_order_id UUID,
  p_driver_id UUID
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_trusted boolean;
  v_order public.orders%ROWTYPE;
  v_driver_role text;
  v_driver_active boolean;
  v_driver_online boolean;
  v_has_valid_offer boolean;
BEGIN
  v_is_trusted := (
    auth.role() = 'service_role'
    OR (auth.role() IS NULL AND session_user IN ('postgres', 'supabase_admin'))
    OR public.is_admin()
  );

  IF NOT v_is_trusted THEN
    IF auth.uid() IS NULL OR p_driver_id IS DISTINCT FROM auth.uid() THEN
      RETURN jsonb_build_object(
        'success', false,
        'message', 'No autorizado para aceptar pedidos en nombre de otro repartidor.'
      );
    END IF;
  END IF;

  -- Verificar que el repartidor exista, sea driver, esté activo y conectado
  SELECT role, is_active, is_online
  INTO v_driver_role, v_driver_active, v_driver_online
  FROM public.profiles
  WHERE id = p_driver_id
  FOR UPDATE;

  IF NOT FOUND OR v_driver_role <> 'driver' OR v_driver_active IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'success', false,
      'message', 'Tu cuenta está suspendida por la central. Comunícate para habilitar tu servicio.'
    );
  END IF;

  IF v_driver_online IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'success', false,
      'message', 'Debes estar conectado para aceptar pedidos.'
    );
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.orders
    WHERE driver_id = p_driver_id
      AND status IN ('accepted', 'picked_up')
  ) THEN
    RETURN jsonb_build_object(
      'success', false,
      'message', 'Ya tienes un pedido en curso. Entrégalo antes de aceptar otro.'
    );
  END IF;

  -- Bloqueo pesimista a nivel de fila para evitar condición de carrera entre repartidores
  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_order.status <> 'pending' THEN
    RETURN jsonb_build_object(
      'success', false,
      'message', 'Este pedido ya fue tomado por otro repartidor'
    );
  END IF;

  -- Si el pedido está en modo "nearest", validar oferta vigente para este repartidor
  IF v_order.dispatch_mode = 'nearest' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.order_offers
      WHERE order_id = p_order_id
        AND driver_id = p_driver_id
        AND status = 'offered'
        AND expires_at > now()
    ) INTO v_has_valid_offer;

    IF NOT v_has_valid_offer THEN
      RETURN jsonb_build_object(
        'success', false,
        'message', 'Este pedido está asignado en oferta a otro repartidor o la oferta expiró.'
      );
    END IF;
  END IF;

  -- Asignar atómicamente el pedido al repartidor
  PERFORM set_config('app.internal_accept_order', 'true', true);

  UPDATE public.orders
  SET
    status = 'accepted',
    driver_id = p_driver_id,
    accepted_at = now()
  WHERE id = p_order_id;

  PERFORM set_config('app.internal_accept_order', 'false', true);

  -- Cerrar ofertas asociadas en order_offers
  UPDATE public.order_offers
  SET status = CASE
    WHEN driver_id = p_driver_id THEN 'accepted'
    ELSE 'expired'
  END
  WHERE order_id = p_order_id
    AND status = 'offered';

  RETURN jsonb_build_object(
    'success', true,
    'message', 'Pedido asignado correctamente',
    'order_id', p_order_id
  );
END;
$$;

-- ============================================================================
-- 6. TABLA: app_settings (Configuración global de Central, ej. sonido de alerta)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "app_settings_authenticated_select" ON public.app_settings;
CREATE POLICY "app_settings_authenticated_select"
  ON public.app_settings
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "app_settings_admin_all" ON public.app_settings;
CREATE POLICY "app_settings_admin_all"
  ON public.app_settings
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

REVOKE ALL ON TABLE public.profiles, public.orders, public.order_offers, public.app_settings FROM anon;
REVOKE ALL ON SEQUENCE public.orders_code_seq FROM anon;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.accept_order(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.protect_profile_admin_fields() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.protect_order_driver_fields() FROM PUBLIC, anon;

GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.profiles, public.orders, public.order_offers, public.app_settings TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.orders_code_seq TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.accept_order(UUID, UUID) TO authenticated, service_role;

-- ============================================================================
-- 7. REALTIME: Publicación en vivo de cambios para Central y Repartidores
-- ============================================================================
ALTER PUBLICATION supabase_realtime ADD TABLE public.orders, public.profiles, public.order_offers, public.app_settings;
