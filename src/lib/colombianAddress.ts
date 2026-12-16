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

export interface NamedAvenueAddress {
  avenueAliases: string[];
  avenueDisplayName: string;
  crossKinds: StreetKind[];
  crossNumber: string;
  crossLetter: string;
  crossBis: boolean;
  houseNumber: number | null;
  extraArea: string | null;
}

function normalizeAddressString(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/(?:n°|nº)\s*/gi, '#')
    .replace(/\b(?:nro\.?|no\.?|num\.?|n[uú]mero)\s+(?=\d)/gi, '#')
    .replace(/#\s+/g, '#')
    .replace(
      /^(?:avenida|avda\.?|av\.?)\s+(?=(?:calle|cll|cl|carrera|cra|cr|kr|krr|diagonal|diag|dg|transversal|transv|tv|trv)\b)/i,
      ''
    );
}

const NAMED_VALLEDUPAR_AVENUES: Array<{
  displayName: string;
  patterns: RegExp;
  osmNames: string[];
  defaultCrossKinds: StreetKind[];
}> = [
  {
    displayName: 'Avenida Circunvalar',
    patterns: /(?:avenida|avda\.?|av\.?)?\s*circunvalar/i,
    osmNames: ['Avenida Circunvalar', 'Carrera 23'],
    defaultCrossKinds: ['Calle', 'Diagonal'],
  },
  {
    displayName: 'Avenida Simón Bolívar',
    patterns: /(?:avenida|avda\.?|av\.?)?\s*sim[oó]n\s+bol[ií]var/i,
    osmNames: ['Avenida Simón Bolívar', 'Avenida Carrera 19', 'Carrera 19'],
    defaultCrossKinds: ['Calle', 'Diagonal'],
  },
  {
    displayName: 'Avenida Fundación',
    patterns: /(?:avenida|avda\.?|av\.?)?\s*fundaci[oó]n/i,
    osmNames: ['Avenida Calle 16', 'Calle 16'],
    defaultCrossKinds: ['Carrera', 'Transversal'],
  },
  {
    displayName: 'Avenida Los Militares',
    patterns: /(?:avenida|avda\.?|av\.?)?\s*(?:de\s+)?los\s+militares/i,
    osmNames: ['Avenida Carrera 31', 'Carrera 31', 'Crrera 31'],
    defaultCrossKinds: ['Calle', 'Diagonal'],
  },
  {
    displayName: 'Avenida Hurtado',
    patterns: /(?:avenida|avda\.?|av\.?)?\s*hurtado/i,
    osmNames: ['Avenida Carrera 9', 'Carrera 9'],
    defaultCrossKinds: ['Calle', 'Diagonal'],
  },
  {
    displayName: 'Avenida Pastrana',
    patterns: /(?:avenida|avda\.?|av\.?)?\s*pastrana/i,
    osmNames: ['Avenida Pastrana'],
    defaultCrossKinds: ['Calle', 'Carrera'],
  },
  {
    displayName: 'Avenida Salguero',
    patterns: /(?:avenida|avda\.?|av\.?)?\s*salguero/i,
    osmNames: ['Avenida Salguero'],
    defaultCrossKinds: ['Calle', 'Carrera'],
  },
  {
    displayName: 'Avenida Sierra Nevada',
    patterns: /(?:avenida|avda\.?|av\.?)?\s*sierra\s+nevada/i,
    osmNames: ['Avenida Sierra Nevada'],
    defaultCrossKinds: ['Calle', 'Carrera'],
  },
  {
    displayName: 'Avenida 450 Años',
    patterns: /(?:avenida|avda\.?|av\.?)?\s*(?:de\s+los\s+)?450\s*a[nñ]os/i,
    osmNames: ['Avenida 450 años'],
    defaultCrossKinds: ['Carrera', 'Calle'],
  },
  {
    displayName: 'Avenida Francisco El Hombre',
    patterns: /(?:avenida|avda\.?|av\.?)?\s*francisco\s+el\s+hombre/i,
    osmNames: ['Avenida Francisco El Hombre'],
    defaultCrossKinds: ['Carrera', 'Calle'],
  },
  {
    displayName: 'Avenida Adalberto Ovalle',
    patterns: /(?:avenida|avda\.?|av\.?)?\s*adalberto\s+o['´’]?valle/i,
    osmNames: ['Avenida Adalberto O´Valle'],
    defaultCrossKinds: ['Calle', 'Carrera'],
  },
  {
    displayName: 'Avenida El Edén',
    patterns: /(?:avenida|avda\.?|av\.?)?\s*(?:el\s+)?ed[eé]n/i,
    osmNames: ['Avenida El Edén'],
    defaultCrossKinds: ['Carrera', 'Calle'],
  },
];

export function parseNamedAvenueAddress(
  raw: string
): NamedAvenueAddress | null {
  const normalized = normalizeAddressString(raw);
  for (const av of NAMED_VALLEDUPAR_AVENUES) {
    const startRe = new RegExp(
      `^${av.patterns.source}(?:\\s*#|\\s+(?:con|y|x|e|&|\\/))\\s*(?:${KIND_GROUP}\\.?\\s+)?(\\d{1,3})(?:\\s*([a-z])(?![a-z]))?(?:\\s+(bis))?(?:\\s*[-–]\\s*(\\d{1,3}))?(?:[\\s,;]+(.+))?$`,
      'i'
    );
    const m = normalized.match(startRe);
    if (m) {
      const explicitKind = m[1] ? normalizeStreetKind(m[1]) : null;
      const crossNumber = normalizeNumberToken(m[2]);
      if (!crossNumber) continue;
      const houseRaw = m[5] ? Number(m[5]) : NaN;
      return {
        avenueAliases: av.osmNames,
        avenueDisplayName: av.displayName,
        crossKinds: explicitKind ? [explicitKind] : av.defaultCrossKinds,
        crossNumber,
        crossLetter: normalizeLetterToken(m[3]),
        crossBis: Boolean(m[4]),
        houseNumber: Number.isFinite(houseRaw) ? houseRaw : null,
        extraArea: cleanExtraArea(m[6]),
      };
    }

    const endRe = new RegExp(
      `^${KIND_GROUP}\\.?\\s+(\\d{1,3})(?:\\s*([a-z])(?![a-z]))?(?:\\s+(bis))?\\s+(?:con|y|x|e|&|\\/)\\s+${av.patterns.source}(?:[\\s,;]+(.+))?$`,
      'i'
    );
    const mEnd = normalized.match(endRe);
    if (mEnd) {
      const explicitKind = normalizeStreetKind(mEnd[1]);
      const crossNumber = normalizeNumberToken(mEnd[2]);
      if (!explicitKind || !crossNumber) continue;
      return {
        avenueAliases: av.osmNames,
        avenueDisplayName: av.displayName,
        crossKinds: [explicitKind],
        crossNumber,
        crossLetter: normalizeLetterToken(mEnd[3]),
        crossBis: Boolean(mEnd[4]),
        houseNumber: null,
        extraArea: cleanExtraArea(mEnd[5]),
      };
    }
  }
  return null;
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
