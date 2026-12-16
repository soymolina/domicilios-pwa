export type StreetKind =
  | 'Calle'
  | 'Carrera'
  | 'Diagonal'
  | 'Transversal'
  | 'Avenida';

export interface ParsedColombianAddress {
  primaryKind: StreetKind;
  primaryNumber: string;
  primaryLetter: string;
  primaryBis: boolean;
  secondaryKinds: StreetKind[];
  secondaryNumber: string;
  secondaryLetter: string;
  secondaryBis: boolean;
  houseNumber: number | null;
  extraArea: string | null;
}

export const VALLEDUPAR_CENTER = {
  lat: 10.4631,
  lng: -73.2532,
};

export const VALLEDUPAR_BBOX = {
  south: 10.37,
  west: -73.35,
  north: 10.55,
  east: -73.17,
};

export function isWithinValleduparBounds(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 10.34 &&
    lat <= 10.58 &&
    lng >= -73.38 &&
    lng <= -73.13
  );
}

const STREET_KIND_PREFIXES: Record<StreetKind, string> = {
  Calle: 'Calle|Cll[.]?|Cl[.]?',
  Carrera: 'Carrera|Cra[.]?|Cr[.]?|Kr[.]?|Krr[.]?',
  Diagonal: 'Diagonal|Diag[.]?|Dg[.]?',
  Transversal: 'Transversal|Transv[.]?|Tv[.]?|Trv[.]?',
  Avenida: 'Avenida|Avda[.]?|Av[.]?',
};

function stripAccents(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeStreetKind(rawToken: string): StreetKind | null {
  const clean = stripAccents(rawToken).replace(/\./g, '').trim().toLowerCase();
  switch (clean) {
    case 'calle':
    case 'cll':
    case 'cl':
      return 'Calle';
    case 'carrera':
    case 'cra':
    case 'cr':
    case 'kr':
    case 'krr':
      return 'Carrera';
    case 'diagonal':
    case 'diag':
    case 'dg':
      return 'Diagonal';
    case 'transversal':
    case 'transv':
    case 'tv':
    case 'trv':
      return 'Transversal';
    case 'avenida':
    case 'avda':
    case 'av':
      return 'Avenida';
    default:
      return null;
  }
}

function inferCrossStreetKinds(primary: StreetKind): StreetKind[] {
  switch (primary) {
    case 'Calle':
      return ['Carrera', 'Transversal', 'Avenida'];
    case 'Carrera':
      return ['Calle', 'Diagonal', 'Avenida'];
    case 'Diagonal':
      return ['Transversal', 'Carrera', 'Calle'];
    case 'Transversal':
      return ['Diagonal', 'Calle', 'Carrera'];
    case 'Avenida':
      return ['Calle', 'Carrera'];
  }
}

function normalizeNumberToken(raw: string): string | null {
  if (!/^\d{1,3}$/.test(raw)) return null;
  const stripped = raw.replace(/^0+(?=\d)/, '');
  return stripped.length > 0 ? stripped : null;
}

function normalizeLetterToken(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim().toUpperCase();
  return /^[A-Z]$/.test(trimmed) ? trimmed : '';
}

function cleanExtraArea(raw?: string): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(
      /\b(?:casa|cs|apto|apartamento|ap|piso|pis|torre|tr|interior|int|local|loc|lote|lt|bodega|oficina|of|edificio|ed|bloque|blq|etapa|mz|manzana|porteria|port|segundo|tercero)\b\.?(?:\s*[#-]?\s*[a-z0-9-]+)?/gi,
      ' '
    )
    .replace(/\b(?:barrio|brr|urb|urbanizacion|conj|conjunto)\b\.?/gi, ' ')
    .replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned.length >= 3 ? cleaned : null;
}

function normalizeAddressString(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/(?:n°|nº)\s*/gi, '#')
    .replace(/\b(?:nro\.?|no\.?|num\.?|n[uú]mero)\s+(?=\d)/gi, '#')
    .replace(/#\s+/g, '#');
}

const KIND_GROUP =
  '(calle|cll|cl|carrera|cra|cr|kr|krr|diagonal|diag|dg|transversal|transv|tv|trv|avenida|avda|av)';

const STANDARD_HASH_RE = new RegExp(
  `^${KIND_GROUP}\\.?\\s+(\\d{1,3})(?:\\s*([a-z])(?![a-z]))?(?:\\s+(bis))?\\s*#\\s*(\\d{1,3})(?:\\s*([a-z])(?![a-z]))?(?:\\s+(bis))?(?:\\s*[-–]\\s*(\\d{1,3}))?(?:[\\s,;]+(.+))?$`,
  'i'
);

const INTERSECTION_RE = new RegExp(
  `^${KIND_GROUP}\\.?\\s+(\\d{1,3})(?:\\s*([a-z])(?![a-z]))?(?:\\s+(bis))?\\s+(?:con|y|x|e|&|\\/)\\s+(?:${KIND_GROUP}\\.?\\s+)?(\\d{1,3})(?:\\s*([a-z])(?![a-z]))?(?:\\s+(bis))?(?:[\\s,;]+(.+))?$`,
  'i'
);

const NO_HASH_HYPHEN_RE = new RegExp(
  `^${KIND_GROUP}\\.?\\s+(\\d{1,3})(?:\\s*([a-z])(?![a-z]))?(?:\\s+(bis))?\\s+(\\d{1,3})(?:\\s*([a-z])(?![a-z]))?(?:\\s+(bis))?\\s*[-–]\\s*(\\d{1,3})(?:[\\s,;]+(.+))?$`,
  'i'
);

export function parseColombianAddress(
  raw: string
): ParsedColombianAddress | null {
  const normalized = normalizeAddressString(raw);
  if (normalized.length < 4) return null;

  const hashMatch = normalized.match(STANDARD_HASH_RE);
  if (hashMatch) {
    const primaryKind = normalizeStreetKind(hashMatch[1]);
    const primaryNumber = normalizeNumberToken(hashMatch[2]);
    const secondaryNumber = normalizeNumberToken(hashMatch[5]);
    if (!primaryKind || !primaryNumber || !secondaryNumber) return null;

    const houseRaw = hashMatch[8] ? Number(hashMatch[8]) : NaN;
    return {
      primaryKind,
      primaryNumber,
      primaryLetter: normalizeLetterToken(hashMatch[3]),
      primaryBis: Boolean(hashMatch[4]),
      secondaryKinds: inferCrossStreetKinds(primaryKind),
      secondaryNumber,
      secondaryLetter: normalizeLetterToken(hashMatch[6]),
      secondaryBis: Boolean(hashMatch[7]),
      houseNumber: Number.isFinite(houseRaw) ? houseRaw : null,
      extraArea: cleanExtraArea(hashMatch[9]),
    };
  }

  const interMatch = normalized.match(INTERSECTION_RE);
  if (interMatch) {
    const primaryKind = normalizeStreetKind(interMatch[1]);
    const primaryNumber = normalizeNumberToken(interMatch[2]);
    const explicitSecondaryKind = interMatch[5]
      ? normalizeStreetKind(interMatch[5])
      : null;
    const secondaryNumber = normalizeNumberToken(interMatch[6]);
    if (!primaryKind || !primaryNumber || !secondaryNumber) return null;

    return {
      primaryKind,
      primaryNumber,
      primaryLetter: normalizeLetterToken(interMatch[3]),
      primaryBis: Boolean(interMatch[4]),
      secondaryKinds: explicitSecondaryKind
        ? [explicitSecondaryKind]
        : inferCrossStreetKinds(primaryKind),
      secondaryNumber,
      secondaryLetter: normalizeLetterToken(interMatch[7]),
      secondaryBis: Boolean(interMatch[8]),
      houseNumber: null,
      extraArea: cleanExtraArea(interMatch[9]),
    };
  }

  const noHashMatch = normalized.match(NO_HASH_HYPHEN_RE);
  if (noHashMatch) {
    const primaryKind = normalizeStreetKind(noHashMatch[1]);
    const primaryNumber = normalizeNumberToken(noHashMatch[2]);
    const secondaryNumber = normalizeNumberToken(noHashMatch[5]);
    if (!primaryKind || !primaryNumber || !secondaryNumber) return null;

    const houseRaw = noHashMatch[8] ? Number(noHashMatch[8]) : NaN;
    return {
      primaryKind,
      primaryNumber,
      primaryLetter: normalizeLetterToken(noHashMatch[3]),
      primaryBis: Boolean(noHashMatch[4]),
      secondaryKinds: inferCrossStreetKinds(primaryKind),
      secondaryNumber,
      secondaryLetter: normalizeLetterToken(noHashMatch[6]),
      secondaryBis: Boolean(noHashMatch[7]),
      houseNumber: Number.isFinite(houseRaw) ? houseRaw : null,
      extraArea: cleanExtraArea(noHashMatch[9]),
    };
  }

  return null;
}

export function extractNeighborhoodHint(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const barrioMatch = trimmed.match(
    /\b(?:barrio|brr|urbanizacion|urb|conjunto|conj)\.?\s+([^,;]+)/i
  );
  if (barrioMatch) {
    const cleaned = cleanExtraArea(barrioMatch[1]);
    if (cleaned) return cleaned;
  }

  const commaParts = trimmed
    .split(',')
    .map((p) => cleanExtraArea(p))
    .filter((p): p is string => Boolean(p));

  if (commaParts.length > 1) {
    return commaParts[commaParts.length - 1];
  }

  return cleanExtraArea(trimmed);
}

export function buildOverpassStreetRegex(
  kinds: StreetKind[],
  num: string,
  letter: string,
  bis: boolean
): string {
  const safeNum = normalizeNumberToken(num);
  if (!safeNum) {
    throw new Error('Invalid street number for Overpass query');
  }
  const safeLetter = normalizeLetterToken(letter);
  const prefixes = kinds
    .map((kind) => STREET_KIND_PREFIXES[kind])
    .filter(Boolean)
    .join('|');

  const letterPart = safeLetter ? ` *${safeLetter}` : '';

  return `^(${prefixes}) +0?${safeNum}${letterPart}${bis ? ' +bis' : ''}( |-|$)`;
}

export function formatStreetComponent(
  kind: StreetKind,
  num: string,
  letter: string,
  bis: boolean
): string {
  return `${kind} ${num}${letter}${bis ? ' Bis' : ''}`;
}

export function buildFormattedColombianQuery(
  parsed: ParsedColombianAddress
): string[] {
  const primary = formatStreetComponent(
    parsed.primaryKind,
    parsed.primaryNumber,
    parsed.primaryLetter,
    parsed.primaryBis
  );
  const secondaryStreet = formatStreetComponent(
    parsed.secondaryKinds[0],
    parsed.secondaryNumber,
    parsed.secondaryLetter,
    parsed.secondaryBis
  );
  const secondaryPlaque = `${parsed.secondaryNumber}${parsed.secondaryLetter}${
    parsed.secondaryBis ? ' Bis' : ''
  }${parsed.houseNumber !== null ? `-${parsed.houseNumber}` : ''}`;

  const results: string[] = [];
  if (parsed.extraArea) {
    results.push(`${primary} # ${secondaryPlaque}, ${parsed.extraArea}`);
  }
  results.push(`${primary} con ${secondaryStreet}`);
  results.push(`${primary} # ${secondaryPlaque}`);
  return results;
}
