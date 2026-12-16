#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(
  __dirname,
  '../src/data/valleduparStreets.json'
);

const BBOX = {
  south: 10.415,
  north: 10.505,
  west: -73.305,
  east: -73.215,
};

const GRID_ROWS = 6;
const GRID_COLS = 6;
const CONCURRENCY = 2;
const USER_AGENT =
  'MensajeriaNexaValledupar/1.0 (https://domicilios-pwa.vercel.app)';

const PLACE_VALUES = new Set([
  'neighbourhood',
  'suburb',
  'quarter',
  'residential',
  'hamlet',
]);

const MAJOR_AMENITIES = new Set([
  'hospital',
  'clinic',
  'university',
  'college',
  'bus_station',
  'marketplace',
  'townhall',
  'police',
  'stadium',
]);

function round5(val) {
  return Math.round(val * 100000) / 100000;
}

function approxMeters(lat1, lng1, lat2, lng2) {
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  const dx = (lng2 - lng1) * mPerDegLng;
  const dy = (lat2 - lat1) * mPerDegLat;
  return Math.hypot(dx, dy);
}

function simplifyPolyline(coords) {
  if (coords.length <= 2) return coords;
  const result = [coords[0]];
  for (let i = 1; i < coords.length - 1; i += 1) {
    const prev = result[result.length - 1];
    const curr = coords[i];
    if (approxMeters(prev[0], prev[1], curr[0], curr[1]) >= 4) {
      result.push(curr);
    }
  }
  const last = coords[coords.length - 1];
  const prevLast = result[result.length - 1];
  if (last[0] !== prevLast[0] || last[1] !== prevLast[1]) {
    result.push(last);
  }
  return result;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchTile(tile, depth = 0) {
  const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${tile.west.toFixed(
    6
  )},${tile.south.toFixed(6)},${tile.east.toFixed(6)},${tile.north.toFixed(6)}`;

  for (let attempt = 0; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(15000),
      });

      if (res.status === 400) {
        if (depth < 2) {
          const midLat = (tile.south + tile.north) / 2;
          const midLng = (tile.west + tile.east) / 2;
          const subs = [
            { south: tile.south, north: midLat, west: tile.west, east: midLng },
            { south: tile.south, north: midLat, west: midLng, east: tile.east },
            { south: midLat, north: tile.north, west: tile.west, east: midLng },
            { south: midLat, north: tile.north, west: midLng, east: tile.east },
          ];
          const chunks = [];
          for (const sub of subs) {
            chunks.push(...(await fetchTile(sub, depth + 1)));
          }
          return chunks;
        }
        throw new Error(`HTTP 400 too many nodes at max depth for ${url}`);
      }

      if (res.status === 429 || res.status >= 500) {
        if (attempt < 2) {
          await sleep(1000 * (attempt + 1));
          continue;
        }
        throw new Error(`HTTP ${res.status} on ${url}`);
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} on ${url}`);
      }

      const data = await res.json();
      return [data];
    } catch (err) {
      if (attempt < 2) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  return [];
}

async function main() {
  const tiles = [];
  const latStep = (BBOX.north - BBOX.south) / GRID_ROWS;
  const lngStep = (BBOX.east - BBOX.west) / GRID_COLS;

  for (let r = 0; r < GRID_ROWS; r += 1) {
    for (let c = 0; c < GRID_COLS; c += 1) {
      tiles.push({
        south: BBOX.south + r * latStep,
        north: BBOX.south + (r + 1) * latStep,
        west: BBOX.west + c * lngStep,
        east: BBOX.west + (c + 1) * lngStep,
      });
    }
  }

  console.log(`Fetching ${tiles.length} Valledupar OSM tiles...`);
  const datasets = [];
  let cursor = 0;

  async function worker() {
    while (cursor < tiles.length) {
      const idx = cursor;
      cursor += 1;
      const chunks = await fetchTile(tiles[idx], 0);
      datasets.push(...chunks);
      if ((idx + 1) % 6 === 0 || idx === tiles.length - 1) {
        console.log(`  Fetched ${idx + 1}/${tiles.length} base tiles`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  const seenWays = new Map();
  const seenPlaces = new Map();

  for (const data of datasets) {
    const nodeMap = new Map();
    for (const el of data.elements || []) {
      if (
        el.type === 'node' &&
        typeof el.lat === 'number' &&
        typeof el.lon === 'number'
      ) {
        nodeMap.set(el.id, [round5(el.lat), round5(el.lon)]);
      }
    }

    for (const el of data.elements || []) {
      const tags = el.tags || {};
      const name = typeof tags.name === 'string' ? tags.name.trim() : '';
      if (!name) continue;

      if (el.type === 'way' && tags.highway) {
        if (!seenWays.has(el.id)) {
          const pts = [];
          for (const nid of el.nodes || []) {
            const pt = nodeMap.get(nid);
            if (!pt) continue;
            const last = pts[pts.length - 1];
            if (!last || last[0] !== pt[0] || last[1] !== pt[1]) {
              pts.push(pt);
            }
          }
          if (pts.length >= 2) {
            seenWays.set(el.id, {
              name,
              coords: simplifyPolyline(pts),
            });
          }
        }
      }

      const placeKind = PLACE_VALUES.has(tags.place)
        ? tags.place
        : tags.landuse === 'residential'
        ? 'residential'
        : tags.shop === 'mall'
        ? 'mall'
        : MAJOR_AMENITIES.has(tags.amenity)
        ? tags.amenity
        : tags.leisure === 'park'
        ? 'park'
        : null;

      if (placeKind) {
        let lat = null;
        let lng = null;
        if (
          el.type === 'node' &&
          typeof el.lat === 'number' &&
          typeof el.lon === 'number'
        ) {
          lat = round5(el.lat);
          lng = round5(el.lon);
        } else if (el.type === 'way' && Array.isArray(el.nodes)) {
          const pts = el.nodes
            .map((nid) => nodeMap.get(nid))
            .filter(Boolean);
          if (pts.length > 0) {
            lat = round5(pts.reduce((s, p) => s + p[0], 0) / pts.length);
            lng = round5(pts.reduce((s, p) => s + p[1], 0) / pts.length);
          }
        }
        if (lat !== null && lng !== null) {
          const placeKey = `${name.toLowerCase()}::${placeKind}`;
          if (!seenPlaces.has(placeKey)) {
            seenPlaces.set(placeKey, { name, lat, lng, kind: placeKind });
          }
        }
      }
    }
  }

  const streets = {};
  let polylineCount = 0;
  for (const way of seenWays.values()) {
    if (!streets[way.name]) {
      streets[way.name] = [];
    }
    streets[way.name].push(way.coords);
    polylineCount += 1;
  }

  const sortedStreets = {};
  for (const name of Object.keys(streets).sort((a, b) =>
    a.localeCompare(b, 'es')
  )) {
    sortedStreets[name] = streets[name];
  }

  const places = [...seenPlaces.values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'es')
  );

  const payload = {
    bbox: BBOX,
    generatedAt: new Date().toISOString(),
    streets: sortedStreets,
    places,
  };

  await fs.mkdir(path.dirname(OUT_PATH), { recursive: true });
  const serialized = JSON.stringify(payload);
  await fs.writeFile(OUT_PATH, serialized, 'utf8');

  const sizeKb = Math.round((Buffer.byteLength(serialized, 'utf8') / 1024) * 10) / 10;
  const uniqueStreetNames = Object.keys(sortedStreets);

  console.log(`\nSaved ${OUT_PATH}`);
  console.log(`Unique street names: ${uniqueStreetNames.length}`);
  console.log(`Total polylines: ${polylineCount}`);
  console.log(`Total places: ${places.length}`);
  console.log(`File size: ${sizeKb} KB`);

  const corridors = uniqueStreetNames.filter((n) =>
    /av|circunvalar|bol[ií]var|fundaci[oó]n|hurtado|militar|popa|sierra|salguero|pedro|glorieta/i.test(
      n
    )
  );
  console.log('\nValledupar avenues & corridors found in OSM:');
  console.log(JSON.stringify(corridors, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
