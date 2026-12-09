const COLOMBIA_TZ = 'America/Bogota';

/**
 * Formatea valores enteros en Pesos Colombianos sin decimales (ej. $5.000, $50.000)
 */
export function formatCOP(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const absFormatted = new Intl.NumberFormat('es-CO', {
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  }).format(Math.abs(safe));
  return `${safe < 0 ? '-' : ''}$${absFormatted}`;
}

/**
 * Formatea hora en zona horaria de Colombia (America/Bogota, UTC-5)
 */
export function formatColombiaTime(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: COLOMBIA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

/**
 * Formatea fecha y hora en zona horaria de Colombia (America/Bogota, UTC-5)
 */
export function formatColombiaDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: COLOMBIA_TZ,
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

/**
 * Convierte una fecha ISO a clave YYYY-MM-DD en zona horaria America/Bogota
 */
export function toColombiaDateKey(iso?: string | null): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: COLOMBIA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

/**
 * Retorna la fecha actual YYYY-MM-DD en Colombia (America/Bogota)
 */
export function getTodayColombiaDateKey(): string {
  return toColombiaDateKey(new Date().toISOString());
}

function formatValleduparAddressQuery(address: string): string {
  const cleanAddress = address.trim();
  const lowerAddress = cleanAddress.toLowerCase();
  return lowerAddress.includes('valledupar')
    ? lowerAddress.includes('colombia')
      ? cleanAddress
      : `${cleanAddress}, Colombia`
    : `${cleanAddress}, Valledupar, Cesar, Colombia`;
}

/**
 * Construye URL directa de navegación paso a paso en Google Maps
 */
export function buildGoogleMapsNavUrl(params: {
  lat?: number | null;
  lng?: number | null;
  address: string;
}): string {
  const hasValidCoords =
    typeof params.lat === 'number' &&
    Number.isFinite(params.lat) &&
    typeof params.lng === 'number' &&
    Number.isFinite(params.lng);

  const addressQuery = formatValleduparAddressQuery(params.address);

  const destination = hasValidCoords
    ? `${params.lat},${params.lng}`
    : encodeURIComponent(addressQuery);

  return `https://www.google.com/maps/dir/?api=1&destination=${destination}&travelmode=driving`;
}

export interface NavLinkResult {
  href: string;
  isNativeScheme: boolean;
}

/**
 * Construye enlace para abrir la app de mapas predeterminada del celular
 * (geo: en Android, Apple Maps en iOS, Google Maps web en escritorio)
 */
export function buildDefaultMapsNavUrl(params: {
  lat?: number | null;
  lng?: number | null;
  address: string;
}): NavLinkResult {
  const hasValidCoords =
    typeof params.lat === 'number' &&
    Number.isFinite(params.lat) &&
    typeof params.lng === 'number' &&
    Number.isFinite(params.lng);

  const addressQuery = formatValleduparAddressQuery(params.address);

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isAndroid = /Android/i.test(ua);
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (typeof navigator !== 'undefined' &&
      navigator.platform === 'MacIntel' &&
      navigator.maxTouchPoints > 1);

  if (isAndroid) {
    const href = hasValidCoords
      ? `geo:${params.lat},${params.lng}?q=${params.lat},${params.lng}`
      : `geo:0,0?q=${encodeURIComponent(addressQuery)}`;
    return { href, isNativeScheme: true };
  }

  if (isIOS) {
    const daddr = hasValidCoords
      ? `${params.lat},${params.lng}`
      : encodeURIComponent(addressQuery);
    return {
      href: `https://maps.apple.com/?daddr=${daddr}&dirflg=d`,
      isNativeScheme: false,
    };
  }

  return {
    href: buildGoogleMapsNavUrl(params),
    isNativeScheme: false,
  };
}

/**
 * Construye enlace directo a WhatsApp con código de país de Colombia (+57)
 */
export function buildWhatsAppUrl(phone: string, message?: string): string {
  let digits = (phone || '').replace(/\D/g, '');
  if (digits.startsWith('0057')) {
    digits = digits.slice(2);
  } else if (digits.length === 10) {
    digits = `57${digits}`;
  } else if (!digits.startsWith('57') && digits.length > 0) {
    digits = `57${digits}`;
  }

  const base = `https://wa.me/${digits || '57'}`;
  if (message && message.trim().length > 0) {
    return `${base}?text=${encodeURIComponent(message.trim())}`;
  }
  return base;
}
