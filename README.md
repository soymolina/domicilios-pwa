# DomiCentral Colombia — PWA de Despacho de Domicilios y Repartidores

Aplicación Web Progresiva (**PWA**) en tiempo real diseñada específicamente para **centrales de domicilios y repartidores independientes en ciudades de Colombia** (Bogotá, Medellín, Cali, Barranquilla, Bucaramanga, etc.).

Construida con **Next.js (App Router + TypeScript)**, **Tailwind CSS** de alto contraste para lectura bajo luz solar directa, **Supabase (PostgreSQL + Auth + Realtime + RPC `FOR UPDATE`)**, **Leaflet / OpenStreetMap** (sin necesidad de API Keys de pago) y **Web Audio API** nativa.

---

## Características Principales

1. **Dos Interfaces Sincronizadas en Tiempo Real:**
   - **Panel Central (`/admin` y `/admin/finances`):** Creación rápida de pedidos en Pesos Colombianos (`$5.000`, `$8.500`), pin de mapa OpenStreetMap opcional, monitor de pedidos con alerta roja automática cuando un pedido supera **2 minutos** sin repartidor, gestión de repartidores conectados/en servicio/desconectados y **Cuadre de Caja Diario** con exportación a **CSV (compatible con Excel en español)**.
   - **App Móvil PWA del Repartidor (`/driver`):** Switch gigante `CONECTADO / DESCONECTADO`, envío automático de GPS cada **45 segundos**, timbre sonoro generado por **Web Audio API** (cero archivos `.mp3` externos), flujo guiado paso a paso con botones directos a **Google Maps** y **WhatsApp (`+57`)**, y resumen diario de ganancias netas.

2. **Dos Modos de Asignación + Control de Concurrencia Atómico:**
   - **Modo Libre (`first_come`):** Todos los repartidores conectados ven el pedido; la función PostgreSQL `accept_order` bloquea la fila con `SELECT ... FOR UPDATE` garantizando que nunca dos repartidores tomen el mismo domicilio.
   - **Modo Automático por Cercanía (`nearest`):** Calcula distancia geodésica **Haversine** y ofrece el pedido en exclusiva por **25 segundos** al repartidor disponible más cercano. Si rechaza o expira, rota al siguiente más cercano; si ninguno acepta, libera el pedido automáticamente a modo Libre y alerta a la central.

3. **Modo Demo en Tiempo Real Incorporado (Cero Configuración Inicial):**
   - Si no configuras variables de Supabase en `.env.local`, la aplicación activa automáticamente el **Modo Demo Multi-Pestaña** con `localStorage` + `BroadcastChannel('domicilios_realtime_v1')` y datos colombianos realistas precargados.

---

## Inicio Rápido en Local

```bash
npm install
npm run dev
```

Abre `http://localhost:3000` (redirige a `/login`). Puedes abrir `/admin` en una pestaña y `/driver` en otra pestaña para probar todo el ciclo en vivo de inmediato.

Para compilar y ejecutar en modo producción:

```bash
npm run build
npm run start -- -p 3000
```

---

## Conexión con Supabase en Producción

1. Crea un proyecto nuevo en [Supabase](https://supabase.com).
2. Copia el archivo de ejemplo de variables de entorno:

```bash
cp .env.local.example .env.local
```

3. Edita `.env.local` con las credenciales de tu proyecto Supabase (**Project Settings -> API**):

```env
NEXT_PUBLIC_SUPABASE_URL=https://tu-proyecto.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
# Opcional para rotación en servidor en /api/dispatch/nearest:
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
```

4. En el **SQL Editor** de Supabase, ejecuta en orden:
   - **`supabase/schema.sql`**: Crea las tablas `profiles`, `orders`, `order_offers`, activa **Row Level Security (RLS)**, crea la función atómica `public.accept_order(p_order_id, p_driver_id)` con bloqueo `SELECT ... FOR UPDATE`, y habilita `supabase_realtime`.
   - **`supabase/seed.sql`** *(opcional)*: Inserta cuentas de prueba (`central@domicentral.co`, `jhon.mendez@domicentral.co`, `camila.rojas@domicentral.co`) y domicilios de ejemplo en COP.

---

## Instalación como PWA en Celulares Android / iOS

- **Android (Chrome):** Abre la URL en Chrome y toca **"Instalar aplicación"** o **"Agregar a pantalla de inicio"**.
- **iPhone (Safari):** Toca el botón **Compartir** y selecciona **"Agregar a inicio"**.
