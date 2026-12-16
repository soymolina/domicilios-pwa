import valleduparData from '@/data/valleduparStreets.json';
import {
  buildOverpassStreetRegex,
  extractNeighborhoodHint,
  formatStreetComponent,
  parseColombianAddress,
  parseNamedAvenueAddress,
  VALLEDUPAR_CENTER,
  type ParsedColombianAddress,
  type StreetKind,
} from '@/lib/colombianAddress';

export type LocalGeocodePrecision =
  | 'exact'
  | 'intersection'
  | 'street'
  | 'approximate';

export interface LocalGeocodeResult {
  lat: number;
  lng: number;
  precision: LocalGeocodePrecision;
  matchedLabel: string;
}

type LatLngPoint = [number, number];

interface IndexedStreetEntry {
  rawName: string;
  polylines: LatLngPoint[][];
}

interface PlaceEntry {
  name: string;
  normalized: string;
  lat: number;
  lng: number;
  kind: string;
}

interface XYPoint {
  x: number;
  y: number;
}

const M_PER_LAT = 111320;
const M_PER_LNG =
  111320 * Math.cos((VALLEDUPAR_CENTER.lat * Math.PI) / 180);

function round5(val: number): number {
  return Math.round(val * 100000) / 100000;
}

function toXY(pt: LatLngPoint): XYPoint {
  return {
    x: (pt[1] - VALLEDUPAR_CENTER.lng) * M_PER_LNG,
    y: (pt[0] - VALLEDUPAR_CENTER.lat) * M_PER_LAT,
  };
}

function fromXY(xy: XYPoint): LatLngPoint {
  return [
    round5(VALLEDUPAR_CENTER.lat + xy.y / M_PER_LAT),
    round5(VALLEDUPAR_CENTER.lng + xy.x / M_PER_LNG),
  ];
}

function distMeters(a: XYPoint, b: XYPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function normalizeStreetKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\bCRRE?RA\b/g, 'CARRERA')
    .replace(/\bTRAV?ERSAL\b/g, 'TRANSVERSAL')
    .replace(/[´'’`.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizePlaceKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const rawDataset = valleduparData as unknown as {
  streets: Record<string, LatLngPoint[][]>;
  places: Array<{ name: string; lat: number; lng: number; kind: string }>;
};

const normalizedStreetIndex = new Map<string, IndexedStreetEntry[]>();
for (const [rawName, polylines] of Object.entries(rawDataset.streets || {})) {
  const key = normalizeStreetKey(rawName);
  const arr = normalizedStreetIndex.get(key) || [];
  arr.push({ rawName, polylines });
  normalizedStreetIndex.set(key, arr);
}

const indexedPlaces: PlaceEntry[] = (rawDataset.places || []).map((p) => ({
  ...p,
  normalized: normalizePlaceKey(p.name),
}));

// Equivalencias reales de corredores viales en Valledupar (OSM <-> nomenclatura urbana)
const CORRIDOR_ALIASES: Record<string, string[]> = {
  'CARRERA 23': ['Avenida Circunvalar'],
  'AVENIDA CARRERA 23': ['Avenida Circunvalar'],
  'CARRERA 19': ['Avenida Simón Bolívar', 'Avenida Carrera 19'],
  'AVENIDA CARRERA 19': ['Avenida Simón Bolívar', 'Carrera 19'],
  'CARRERA 9': ['Avenida Carrera 9'],
  'AVENIDA CARRERA 9': ['Carrera 9'],
  'CALLE 16': ['Avenida Calle 16'],
  'CARRERA 31': ['Avenida Carrera 31'],
  'CARRERA 4': ['Avenida Carrera 4', 'Avenida 4'],
};

function getEntriesByExactName(name: string): IndexedStreetEntry[] {
  return normalizedStreetIndex.get(normalizeStreetKey(name)) || [];
}

function getStreetEntriesForSpec(
  kind: StreetKind,
  num: string,
  letter: string,
  bis: boolean
): IndexedStreetEntry[] {
  const seen = new Set<string>();
  const out: IndexedStreetEntry[] = [];

  const pushEntry = (entry: IndexedStreetEntry) => {
    if (!seen.has(entry.rawName)) {
      seen.add(entry.rawName);
      out.push(entry);
    }
  };

  const baseForm = `${kind.toUpperCase()} ${num}${letter}${bis ? ' BIS' : ''}`;
  const spacedForm = letter
    ? `${kind.toUpperCase()} ${num} ${letter}${bis ? ' BIS' : ''}`
    : null;

  const exactKeys = [
    baseForm,
    `AVENIDA ${baseForm}`,
    ...(spacedForm ? [spacedForm, `AVENIDA ${spacedForm}`] : []),
  ];

  for (const key of exactKeys) {
    const direct = normalizedStreetIndex.get(key) || [];
    direct.forEach(pushEntry);
    const aliases = CORRIDOR_ALIASES[key] || [];
    for (const alias of aliases) {
      getEntriesByExactName(alias).forEach(pushEntry);
    }
  }

  // Fallback con regex exacta sobre las calles indexadas (por ej. espacios o sufijos extra)
  const re = new RegExp(
    buildOverpassStreetRegex([kind], num, letter, bis),
    'i'
  );
  for (const entries of normalizedStreetIndex.values()) {
    for (const entry of entries) {
      const candidateName = entry.rawName
        .replace(/^Avenida\s+(?=(Calle|Carrera|Diagonal|Transversal)\b)/i, '')
        .replace(/\bCrrera\b/i, 'Carrera');
      if (re.test(candidateName)) {
        pushEntry(entry);
      }
    }
  }

  return out;
}

function segmentIntersection(
  a1: XYPoint,
  a2: XYPoint,
  b1: XYPoint,
  b2: XYPoint
): { point: XYPoint; segT: number } | null {
  const rx = a2.x - a1.x;
  const ry = a2.y - a1.y;
  const sx = b2.x - b1.x;
  const sy = b2.y - b1.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-9) return null;

  const qpx = b1.x - a1.x;
  const qpy = b1.y - a1.y;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;

  if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
    const clampedT = Math.max(0, Math.min(1, t));
    return {
      point: {
        x: a1.x + clampedT * rx,
        y: a1.y + clampedT * ry,
      },
      segT: clampedT,
    };
  }
  return null;
}

function closestPointOnSegment(
  p: XYPoint,
  a: XYPoint,
  b: XYPoint
): { point: XYPoint; distM: number; segT: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) {
    return { point: a, distM: distMeters(p, a), segT: 0 };
  }
  const rawT = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const proj = { x: a.x + t * dx, y: a.y + t * dy };
  return { point: proj, distM: distMeters(p, proj), segT: t };
}

function closestBetweenSegments(
  a1: XYPoint,
  a2: XYPoint,
  b1: XYPoint,
  b2: XYPoint
): { pointOnA: XYPoint; segT: number; distM: number } {
  const exact = segmentIntersection(a1, a2, b1, b2);
  if (exact) {
    return { pointOnA: exact.point, segT: exact.segT, distM: 0 };
  }

  let best = {
    pointOnA: a1,
    segT: 0,
    distM: Infinity,
  };

  const cB1 = closestPointOnSegment(b1, a1, a2);
  const cB2 = closestPointOnSegment(b2, a1, a2);
  const cA1 = closestPointOnSegment(a1, b1, b2);
  const cA2 = closestPointOnSegment(a2, b1, b2);

  const candidates: Array<{ pointOnA: XYPoint; segT: number; distM: number }> = [
    { pointOnA: cB1.point, segT: cB1.segT, distM: cB1.distM },
    { pointOnA: cB2.point, segT: cB2.segT, distM: cB2.distM },
    { pointOnA: a1, segT: 0, distM: cA1.distM },
    { pointOnA: a2, segT: 1, distM: cA2.distM },
  ];

  for (const cand of candidates) {
    if (cand.distM < best.distM) {
      best = cand;
    }
  }

  return best;
}

interface IntersectionHit {
  pointXY: XYPoint;
  point: LatLngPoint;
  distM: number;
  primaryName: string;
  secondaryName: string;
  secondaryRank: number;
  primaryPolylines: XYPoint[][];
  primaryPolyIdx: number;
  primarySegIdx: number;
  primarySegT: number;
  placeDistM: number;
}

function findBestIntersection(
  primaryEntries: IndexedStreetEntry[],
  secondaryBuckets: Array<{ entries: IndexedStreetEntry[]; rank: number }>,
  hintPlaceXY: XYPoint | null
): IntersectionHit | null {
  const hits: IntersectionHit[] = [];

  for (const pEntry of primaryEntries) {
    const pXYPolys = pEntry.polylines.map((poly) => poly.map(toXY));

    for (const secBucket of secondaryBuckets) {
      for (const sEntry of secBucket.entries) {
        const sXYPolys = sEntry.polylines.map((poly) => poly.map(toXY));

        let bestForPair: IntersectionHit | null = null;

        for (let pIdx = 0; pIdx < pXYPolys.length; pIdx += 1) {
          const pPoly = pXYPolys[pIdx];
          for (let ps = 0; ps < pPoly.length - 1; ps += 1) {
            const a1 = pPoly[ps];
            const a2 = pPoly[ps + 1];

            for (const sPoly of sXYPolys) {
              for (let ss = 0; ss < sPoly.length - 1; ss += 1) {
                const res = closestBetweenSegments(
                  a1,
                  a2,
                  sPoly[ss],
                  sPoly[ss + 1]
                );
                if (res.distM > 140) continue;

                const placeDistM = hintPlaceXY
                  ? distMeters(res.pointOnA, hintPlaceXY)
                  : 0;

                if (
                  !bestForPair ||
                  res.distM + 0.5 < bestForPair.distM ||
                  (Math.abs(res.distM - bestForPair.distM) <= 5 &&
                    placeDistM < bestForPair.placeDistM)
                ) {
                  bestForPair = {
                    pointXY: res.pointOnA,
                    point: fromXY(res.pointOnA),
                    distM: res.distM,
                    primaryName: pEntry.rawName,
                    secondaryName: sEntry.rawName,
                    secondaryRank: secBucket.rank,
                    primaryPolylines: pXYPolys,
                    primaryPolyIdx: pIdx,
                    primarySegIdx: ps,
                    primarySegT: res.segT,
                    placeDistM,
                  };
                }
              }
            }
          }
        }

        if (bestForPair) {
          hits.push(bestForPair);
        }
      }
    }
  }

  if (hits.length === 0) return null;

  hits.sort((a, b) => {
    const aExact = a.distM <= 15 ? 0 : 1;
    const bExact = b.distM <= 15 ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;

    if (aExact === 0 && a.secondaryRank !== b.secondaryRank) {
      return a.secondaryRank - b.secondaryRank;
    }

    if (Math.abs(a.distM - b.distM) > 15) {
      return a.distM - b.distM;
    }

    if (a.secondaryRank !== b.secondaryRank) {
      return a.secondaryRank - b.secondaryRank;
    }

    if (hintPlaceXY && Math.abs(a.placeDistM - b.placeDistM) > 25) {
      return a.placeDistM - b.placeDistM;
    }

    return a.distM - b.distM;
  });

  return hits[0];
}

interface PolyWalkBranch {
  vertices: XYPoint[]; // start at vertices[0] ~ hit.pointXY
  firstDir: XYPoint;
}

function collectBranchesFromIntersection(hit: IntersectionHit): PolyWalkBranch[] {
  const branches: PolyWalkBranch[] = [];
  const originPoly = hit.primaryPolylines[hit.primaryPolyIdx];
  const a1 = originPoly[hit.primarySegIdx];
  const a2 = originPoly[hit.primarySegIdx + 1];

  const makeBranch = (verts: XYPoint[]): PolyWalkBranch | null => {
    for (let i = 1; i < verts.length; i += 1) {
      const len = distMeters(verts[0], verts[i]);
      if (len >= 2) {
        return {
          vertices: verts,
          firstDir: {
            x: (verts[i].x - verts[0].x) / len,
            y: (verts[i].y - verts[0].y) / len,
          },
        };
      }
    }
    return null;
  };

  // Rama hacia adelante en la polilínea actual
  if (distMeters(hit.pointXY, a2) > 1 || hit.primarySegIdx + 1 < originPoly.length - 1) {
    const forwardVerts = [
      hit.pointXY,
      ...originPoly.slice(hit.primarySegIdx + 1),
    ];
    const br = makeBranch(forwardVerts);
    if (br) branches.push(br);
  }

  // Rama hacia atrás en la polilínea actual
  if (distMeters(hit.pointXY, a1) > 1 || hit.primarySegIdx > 0) {
    const backwardVerts = [
      hit.pointXY,
      ...originPoly.slice(0, hit.primarySegIdx + 1).reverse(),
    ];
    const br = makeBranch(backwardVerts);
    if (br) branches.push(br);
  }

  // Otras polilíneas de la misma vía que nacen o terminan pegadas al cruce (vías partidas en OSM)
  for (let idx = 0; idx < hit.primaryPolylines.length; idx += 1) {
    if (idx === hit.primaryPolyIdx) continue;
    const poly = hit.primaryPolylines[idx];
    if (poly.length < 2) continue;
    if (distMeters(hit.pointXY, poly[0]) <= 18) {
      const br = makeBranch([hit.pointXY, ...poly]);
      if (br) branches.push(br);
    } else if (distMeters(hit.pointXY, poly[poly.length - 1]) <= 18) {
      const br = makeBranch([hit.pointXY, ...[...poly].reverse()]);
      if (br) branches.push(br);
    }
  }

  return branches;
}

function walkBranch(branch: PolyWalkBranch, distanceM: number): XYPoint {
  let remaining = distanceM;
  for (let i = 0; i < branch.vertices.length - 1; i += 1) {
    const p1 = branch.vertices[i];
    const p2 = branch.vertices[i + 1];
    const segLen = distMeters(p1, p2);
    if (segLen < 0.01) continue;
    if (remaining <= segLen) {
      const ratio = remaining / segLen;
      return {
        x: p1.x + (p2.x - p1.x) * ratio,
        y: p1.y + (p2.y - p1.y) * ratio,
      };
    }
    remaining -= segLen;
  }
  return branch.vertices[branch.vertices.length - 1];
}

function interpolateHouseOffset(
  hit: IntersectionHit,
  houseNumber: number | null,
  primaryAxisKind: 'east_west' | 'north_south',
  nextCrossHit: IntersectionHit | null
): LatLngPoint {
  if (!houseNumber || houseNumber <= 0) {
    return hit.point;
  }

  const branches = collectBranchesFromIntersection(hit);
  if (branches.length === 0) {
    return hit.point;
  }

  // En Valledupar:
  // - Al ir por Calle/Diagonal hacia carreras mayores (ej. #23-04 o #9-15), se avanza hacia el Oeste (x negativo)
  // - Al ir por Carrera/Transversal hacia calles mayores, se avanza hacia el Sur (y negativo)
  let targetDir: XYPoint =
    primaryAxisKind === 'east_west' ? { x: -1, y: 0 } : { x: 0, y: -1 };
  let walkDistanceM = Math.min(85, Math.max(8, houseNumber * 1.8 + 8));

  if (nextCrossHit) {
    const nextDist = distMeters(hit.pointXY, nextCrossHit.pointXY);
    if (nextDist >= 25 && nextDist <= 280) {
      targetDir = {
        x: (nextCrossHit.pointXY.x - hit.pointXY.x) / nextDist,
        y: (nextCrossHit.pointXY.y - hit.pointXY.y) / nextDist,
      };
      walkDistanceM = Math.min(nextDist * 0.85, Math.max(8, (houseNumber / 100) * nextDist));
    }
  }

  let bestBranch: PolyWalkBranch | null = null;
  let bestDot = 0.25; // Exigir alineación razonable hacia la cuadra esperada
  for (const br of branches) {
    const dot = br.firstDir.x * targetDir.x + br.firstDir.y * targetDir.y;
    if (dot > bestDot) {
      bestDot = dot;
      bestBranch = br;
    }
  }

  if (!bestBranch) {
    return hit.point;
  }

  return fromXY(walkBranch(bestBranch, walkDistanceM));
}

export function matchLocalValleduparPlace(rawQuery: string): {
  name: string;
  lat: number;
  lng: number;
  kind: string;
  exact: boolean;
} | null {
  const normQuery = normalizePlaceKey(rawQuery);
  if (normQuery.length < 3) return null;

  // Coincidencia exacta
  const exact = indexedPlaces.find((p) => p.normalized === normQuery);
  if (exact) {
    return {
      name: exact.name,
      lat: exact.lat,
      lng: exact.lng,
      kind: exact.kind,
      exact: true,
    };
  }

  // Coincidencia parcial priorizando barrios/centros comerciales antes que "manzana X barrio"
  const candidates = indexedPlaces.filter(
    (p) =>
      p.normalized.includes(normQuery) ||
      (p.normalized.length >= 4 && normQuery.includes(p.normalized))
  );
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const aManzana = a.normalized.startsWith('manzana ') ? 1 : 0;
    const bManzana = b.normalized.startsWith('manzana ') ? 1 : 0;
    if (aManzana !== bManzana) return aManzana - bManzana;
    return a.name.length - b.name.length;
  });

  const best = candidates[0];
  return {
    name: best.name,
    lat: best.lat,
    lng: best.lng,
    kind: best.kind,
    exact: best.normalized === normQuery,
  };
}

function solveGridParsed(parsed: ParsedColombianAddress): LocalGeocodeResult | null {
  const hintPlace = parsed.extraArea
    ? matchLocalValleduparPlace(parsed.extraArea)
    : null;
  const hintXY = hintPlace ? toXY([hintPlace.lat, hintPlace.lng]) : null;

  const primaryAxisKind: 'east_west' | 'north_south' =
    parsed.primaryKind === 'Calle' || parsed.primaryKind === 'Diagonal'
      ? 'east_west'
      : 'north_south';

  const buildSecondaryBuckets = (
    secNum: string,
    secLetter: string,
    secBis: boolean
  ) =>
    parsed.secondaryKinds
      .map((kind, idx) => ({
        entries: getStreetEntriesForSpec(kind, secNum, secLetter, secBis),
        rank: idx,
      }))
      .filter((b) => b.entries.length > 0);

  // 1. Intento exacto (con letras y bis completos)
  const primaryExact = getStreetEntriesForSpec(
    parsed.primaryKind,
    parsed.primaryNumber,
    parsed.primaryLetter,
    parsed.primaryBis
  );
  const secondaryExact = buildSecondaryBuckets(
    parsed.secondaryNumber,
    parsed.secondaryLetter,
    parsed.secondaryBis
  );

  if (primaryExact.length > 0 && secondaryExact.length > 0) {
    const hit = findBestIntersection(primaryExact, secondaryExact, hintXY);
    if (hit) {
      let nextHit: IntersectionHit | null = null;
      const nextNum = Number(parsed.secondaryNumber) + 1;
      if (parsed.houseNumber && Number.isFinite(nextNum)) {
        const nextBuckets = buildSecondaryBuckets(String(nextNum), '', false);
        if (nextBuckets.length > 0) {
          nextHit = findBestIntersection(
            primaryExact,
            nextBuckets,
            hit.pointXY
          );
        }
      }

      const finalPt = interpolateHouseOffset(
        hit,
        parsed.houseNumber,
        primaryAxisKind,
        nextHit
      );

      return {
        lat: finalPt[0],
        lng: finalPt[1],
        precision: hit.distM <= 35 ? 'intersection' : 'approximate',
        matchedLabel: `${hit.primaryName} con ${hit.secondaryName}`,
      };
    }
  }

  // 2. Fallback sin letra en vía secundaria o principal (ej. Calle 7A -> Calle 7)
  if (parsed.secondaryLetter) {
    const secondaryNoLetter = buildSecondaryBuckets(
      parsed.secondaryNumber,
      '',
      parsed.secondaryBis
    );
    if (primaryExact.length > 0 && secondaryNoLetter.length > 0) {
      const hit = findBestIntersection(primaryExact, secondaryNoLetter, hintXY);
      if (hit) {
        const finalPt = interpolateHouseOffset(
          hit,
          parsed.houseNumber,
          primaryAxisKind,
          null
        );
        return {
          lat: finalPt[0],
          lng: finalPt[1],
          precision: 'approximate',
          matchedLabel: `${hit.primaryName} con ${hit.secondaryName} (aprox.)`,
        };
      }
    }
  }

  if (parsed.primaryLetter) {
    const primaryNoLetter = getStreetEntriesForSpec(
      parsed.primaryKind,
      parsed.primaryNumber,
      '',
      parsed.primaryBis
    );
    if (primaryNoLetter.length > 0 && secondaryExact.length > 0) {
      const hit = findBestIntersection(primaryNoLetter, secondaryExact, hintXY);
      if (hit) {
        const finalPt = interpolateHouseOffset(
          hit,
          parsed.houseNumber,
          primaryAxisKind,
          null
        );
        return {
          lat: finalPt[0],
          lng: finalPt[1],
          precision: 'approximate',
          matchedLabel: `${hit.primaryName} con ${hit.secondaryName} (aprox.)`,
        };
      }
    }
  }

  return null;
}

export function geocodeValleduparLocal(rawQuery: string): LocalGeocodeResult | null {
  const namedAv = parseNamedAvenueAddress(rawQuery);
  if (namedAv) {
    const avEntries = namedAv.avenueAliases.flatMap((alias) =>
      getEntriesByExactName(alias)
    );
    const crossBuckets = namedAv.crossKinds
      .map((kind, idx) => ({
        entries: getStreetEntriesForSpec(
          kind,
          namedAv.crossNumber,
          namedAv.crossLetter,
          namedAv.crossBis
        ),
        rank: idx,
      }))
      .filter((b) => b.entries.length > 0);

    const hintPlace = namedAv.extraArea
      ? matchLocalValleduparPlace(namedAv.extraArea)
      : null;
    const hintXY = hintPlace ? toXY([hintPlace.lat, hintPlace.lng]) : null;

    if (avEntries.length > 0 && crossBuckets.length > 0) {
      const hit = findBestIntersection(avEntries, crossBuckets, hintXY);
      if (hit) {
        const axisKind: 'east_west' | 'north_south' =
          namedAv.crossKinds[0] === 'Calle' ||
          namedAv.crossKinds[0] === 'Diagonal'
            ? 'north_south'
            : 'east_west';
        const finalPt = interpolateHouseOffset(
          hit,
          namedAv.houseNumber,
          axisKind,
          null
        );
        return {
          lat: finalPt[0],
          lng: finalPt[1],
          precision: hit.distM <= 35 ? 'intersection' : 'approximate',
          matchedLabel: `${namedAv.avenueDisplayName} con ${hit.secondaryName}`,
        };
      }
    }
  }

  const parsed = parseColombianAddress(rawQuery);
  if (parsed) {
    const gridHit = solveGridParsed(parsed);
    if (gridHit) return gridHit;
  }

  const placeHit = matchLocalValleduparPlace(rawQuery);
  if (placeHit && placeHit.exact) {
    return {
      lat: placeHit.lat,
      lng: placeHit.lng,
      precision:
        placeHit.kind === 'mall' || placeHit.kind === 'hospital'
          ? 'exact'
          : 'approximate',
      matchedLabel: placeHit.name,
    };
  }

  // Fallback si la calle principal existe en el índice local y se menciona un barrio conocido
  if (parsed && parsed.extraArea) {
    const hint = extractNeighborhoodHint(rawQuery);
    if (hint) {
      const areaHit = matchLocalValleduparPlace(hint);
      if (areaHit) {
        return {
          lat: areaHit.lat,
          lng: areaHit.lng,
          precision: 'approximate',
          matchedLabel: `${formatStreetComponent(
            parsed.primaryKind,
            parsed.primaryNumber,
            parsed.primaryLetter,
            parsed.primaryBis
          )} (${areaHit.name})`,
        };
      }
    }
  }

  return null;
}
