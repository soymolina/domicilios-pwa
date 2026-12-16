-- ============================================================================
-- Mensajería Nexa — Endurecimiento de Seguridad (RLS, Triggers y RPCs)
-- Archivo idempotente: puedes copiarlo completo y ejecutarlo en Supabase SQL Editor.
-- ============================================================================

-- 1. is_admin(): exigir también is_active IS TRUE para bloquear admins suspendidos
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

-- 2. handle_new_user(): nunca confiar en role ni commission_rate enviados al registrarse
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

-- 3. protect_profile_admin_fields(): bloquear cambios de rol/comisión/estado y validar GPS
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

-- 4. protect_order_driver_fields(): impedir que repartidores cambien tarifa o datos comerciales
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

-- 5. accept_order(): verificar identidad del repartidor, estado online y ofertas vigentes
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

  -- Bloquear perfil del repartidor para validar cuenta, rol y conexión activa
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

  -- Bloqueo pesimista sobre el pedido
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

  -- En modo "nearest", exigir una oferta vigente para este repartidor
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

  -- Asignar pedido de forma atómica habilitando el flag transaccional interno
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

-- 6. Endurecer políticas RLS (privacidad de flota y visibilidad de pedidos pendientes)
DROP POLICY IF EXISTS "profiles_authenticated_select" ON public.profiles;
DROP POLICY IF EXISTS "profiles_driver_select_own" ON public.profiles;
CREATE POLICY "profiles_driver_select_own"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = auth.uid());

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

DROP POLICY IF EXISTS "order_offers_driver_update_own" ON public.order_offers;

-- 7. Revocar permisos anónimos y restringir ejecución de funciones sensibles
REVOKE ALL ON TABLE public.profiles, public.orders, public.order_offers, public.app_settings FROM anon;
REVOKE ALL ON SEQUENCE public.orders_code_seq FROM anon;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.accept_order(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_order(UUID, UUID) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.protect_profile_admin_fields() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.protect_order_driver_fields() FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;
