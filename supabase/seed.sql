-- ============================================================================
-- DomiCentral Colombia PWA — Datos Semilla Realistas (Bogotá / Medellín, COP)
-- Nota: En Supabase real, profiles.id referencia auth.users(id). Este script
-- crea usuarios de prueba en auth.users si no existen y luego inserta perfiles y pedidos.
-- ============================================================================

DO $$
DECLARE
  v_admin_id UUID := '00000000-0000-0000-0000-000000000001';
  v_driver1_id UUID := '00000000-0000-0000-0000-000000000101';
  v_driver2_id UUID := '00000000-0000-0000-0000-000000000102';
  v_driver3_id UUID := '00000000-0000-0000-0000-000000000103';
BEGIN
  -- Crear usuarios base en auth.users (entorno local / SQL Editor de Supabase)
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES
    (v_admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'central@domicentral.co', crypt('DomiCentral2026!', gen_salt('bf')), now(), now(), now()),
    (v_driver1_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'jhon.mendez@domicentral.co', crypt('Moto1234!', gen_salt('bf')), now(), now(), now()),
    (v_driver2_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'camila.rojas@domicentral.co', crypt('Moto1234!', gen_salt('bf')), now(), now(), now()),
    (v_driver3_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'brayan.castro@domicentral.co', crypt('Moto1234!', gen_salt('bf')), now(), now(), now())
  ON CONFLICT (id) DO NOTHING;

  -- Perfiles de Administrador y Repartidores en Bogotá (Chapinero / Teusaquillo / Cedritos)
  INSERT INTO public.profiles (id, full_name, phone, role, vehicle_plate, is_online, last_lat, last_lng, last_location_at, commission_rate)
  VALUES
    (v_admin_id, 'Laura Gómez (Central Bogotá)', '3104567890', 'admin', NULL, true, 4.6486, -74.0628, now(), 0.00),
    (v_driver1_id, 'Jhon Jairo Méndez', '3128904512', 'driver', 'KLM-45G', true, 4.6512, -74.0605, now(), 0.20),
    (v_driver2_id, 'Camila Andrea Rojas', '3157742390', 'driver', 'QWE-82F', true, 4.6428, -74.0672, now(), 0.20),
    (v_driver3_id, 'Brayan Stiven Castro', '3206129834', 'driver', 'RTY-19D', false, 4.6681, -74.0540, now() - interval '25 minutes', 0.18)
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    phone = EXCLUDED.phone,
    role = EXCLUDED.role,
    vehicle_plate = EXCLUDED.vehicle_plate,
    is_online = EXCLUDED.is_online,
    last_lat = EXCLUDED.last_lat,
    last_lng = EXCLUDED.last_lng,
    last_location_at = EXCLUDED.last_location_at,
    commission_rate = EXCLUDED.commission_rate;

  -- Pedidos de prueba realistas en Pesos Colombianos (COP)
  INSERT INTO public.orders (
    order_code, client_name, client_phone,
    pickup_address, pickup_lat, pickup_lng,
    delivery_address, delivery_lat, delivery_lng,
    notes, delivery_fee, cash_to_collect, payment_method, dispatch_mode, status,
    driver_id, created_at, accepted_at, picked_up_at, delivered_at
  )
  VALUES
    (
      '#1041',
      'Restaurante El Corral / Cliente Andrés Pardo',
      '3145567811',
      'Cra 13 # 63-24, Chapinero, Bogotá',
      4.6494, -74.0634,
      'Calle 67 # 7-35 Apto 502, Chapinero Alto, Bogotá',
      4.6508, -74.0578,
      'Llevar devuelta de $50.000. Recoger combo hamburguesa a nombre de Andrés.',
      6000,
      34000,
      'efectivo',
      'first_come',
      'pending',
      NULL,
      now() - interval '45 seconds',
      NULL, NULL, NULL
    ),
    (
      '#1042',
      'Droguería La Rebaja / Doña Marta',
      '3112349876',
      'Av. Caracas # 53-18, Galerías, Bogotá',
      4.6415, -74.0660,
      'Cra 24 # 51-40 Casa 2, Teusaquillo, Bogotá',
      4.6398, -74.0745,
      'Medicamentos ya pagados por Nequi. Entregar en portería.',
      5500,
      0,
      'pagado',
      'first_come',
      'pending',
      NULL,
      now() - interval '90 seconds',
      NULL, NULL, NULL
    ),
    (
      '#1039',
      'Asadero Donde Chucho / Carlos Ruiz',
      '3189901122',
      'Calle 72 # 10-34, Quinta Camacho, Bogotá',
      4.6572, -74.0589,
      'Cra 15 # 85-12 Of. 304, Virrey, Bogotá',
      4.6698, -74.0554,
      'Cobrar $42.000 del almuerzo + domicilio por transferencia Bre-B / Nequi.',
      8500,
      42000,
      'efectivo',
      'first_come',
      'delivered',
      v_driver1_id,
      now() - interval '2 hours',
      now() - interval '115 minutes',
      now() - interval '100 minutes',
      now() - interval '80 minutes'
    ),
    (
      '#1040',
      'Panadería Hornitos / Sofía Valencia',
      '3004456677',
      'Cra 17 # 45-22, Palermo, Bogotá',
      4.6341, -74.0691,
      'Calle 48 # 19-15, Palermo, Bogotá',
      4.6365, -74.0710,
      'Caja de pandebonos calientes, llevar con cuidado en maleta.',
      5000,
      28000,
      'efectivo',
      'nearest',
      'delivered',
      v_driver2_id,
      now() - interval '95 minutes',
      now() - interval '93 minutes',
      now() - interval '82 minutes',
      now() - interval '68 minutes'
    );
END $$;
