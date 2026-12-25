import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { setting } from './core.mjs';
import { dashboardUrl } from './dashboard.mjs';

// Use the same conversion library and cache keys as the dashboard. An uninstalled
// dashboard should not prevent reading a profile or lead to mixing coordinate systems.
let gcoord;
try {
  gcoord = createRequire(new URL('package.json', dashboardUrl))('gcoord');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
}

export function workplaceAddressKey(address) {
  return typeof address === 'string' ? address.trim().replace(/\s+/g, ' ') || null : null;
}

// Compare a city with a platform label without discarding the original district
// or treating arbitrary substrings (e.g. 北京路) as a city match.
export function cityFit(location, cities) {
  if (!cities.length || cities.includes('不限')) return 'match';
  const text = typeof location === 'string' ? location.trim() : '';
  if (!text) return 'unknown';
  if (cities.includes(text)) return 'match';
  if (/[、,，/／|或]/u.test(text)) return 'unknown';
  const city = s => s.trim().replace(/^(.{2,})市$/u, '$1');
  const [first, ...rest] = text.split(/[·•・\s—-]+/u);
  const head = first.replace(/^(.{2,}市).+(?:区|县|镇|街道)$/u, '$1');
  if (!head || /(?:区|县|镇|街道)$/.test(head)) return 'unknown';
  if (rest.some(part => part.endsWith('市')) ||
      (/[—-]/u.test(text) && !/(?:区|县|镇|街道)/.test(rest.join('')))) return 'unknown';
  return cities.some(name => city(name) === city(head)) ? 'match' : 'outside';
}

export function locationContext(db) {
  const exists = db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='dashboard_workplace_locations'").get();
  const cache = new Map(exists ? db.prepare('SELECT id,body FROM dashboard_workplace_locations')
    .all().map(row => [row.id, JSON.parse(row.body)]) : []);
  return { home: setting(db, 'dashboardHome', null), cache, conversionAvailable: Boolean(gcoord) };
}

function nativePoint(point) {
  if (!point) return;
  if (point.crs === 'wgs84') return { lat: point.lat, lng: point.lng, source: 'platform' };
  const system = { gcj02: gcoord?.GCJ02, bd09: gcoord?.BD09 }[point.crs];
  if (!system) return;
  const [lng, lat] = gcoord.transform([point.lng, point.lat], system, gcoord.WGS84);
  return { lat, lng, source: 'platform' };
}

export function workplacePlaces(job) {
  const addresses = [...new Set((Array.isArray(job.address) ? job.address : [job.address])
    .filter(workplaceAddressKey).map(address => address.trim()))];
  const office = job.companyProfile?.officeAddress?.trim();
  const coordinates = new Map((job.workplaceCoordinates ?? []).map(point => [workplaceAddressKey(point.address), point]));
  const kind = addresses.length || coordinates.has(null) ? 'work' : office ? 'office' : 'unknown';
  return (addresses.length ? addresses : [kind === 'office' ? office : null]).map(address => {
    const key = workplaceAddressKey(address);
    const id = createHash('sha256').update(JSON.stringify(key
      ? [job.location ?? '', key] : [job.platform, job.id])).digest('hex').slice(0, 24);
    return { id, address, kind, point: kind === 'work' ? nativePoint(coordinates.get(key)) : undefined };
  });
}

export function distance(home, place) {
  if (!home || !place) return null;
  const rad = Math.PI / 180;
  const a = Math.sin((place.lat - home.lat) * rad / 2) ** 2
    + Math.cos(home.lat * rad) * Math.cos(place.lat * rad) * Math.sin((place.lng - home.lng) * rad / 2) ** 2;
  return 12_742.0176 * Math.asin(Math.sqrt(Math.min(1, a)));
}

export function locationFit(job, prefs, context) {
  const places = workplacePlaces(job);
  const options = places.map(place => {
    const cache = context?.cache.get(place.id);
    const point = cache?.source === 'manual' ? cache : place.point ?? cache;
    const work = place.kind === 'work' || (place.kind === 'unknown' && point?.source === 'manual');
    const label = [job.location, job.district, work && place.address].filter(Boolean).join(' ');
    const inArea = area => label.includes(area);
    return {
      address: place.address, distanceKm: work ? distance(context?.home, point) : null,
      excluded: prefs.excludedAreas.some(inArea), preferred: prefs.preferredAreas.some(inArea),
      hasArea: Boolean((work && place.address) || job.district),
    };
  });
  const allowed = options.filter(option => !option.excluded);
  const ordered = [...allowed].sort((a,b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  const nearest = ordered[0];
  const distanceKm = nearest?.distanceKm ?? null;
  const unresolved = allowed.some(option => option.distanceKm === null);
  const max = prefs.maxDistanceKm;
  const outside = max != null && distanceKm != null && distanceKm > max;
  const unknown = unresolved && (distanceKm == null || outside);
  const excluded = [];
  const review = [];
  if (!allowed.length) excluded.push('工作地址在排除区域');
  else {
    if (prefs.excludedAreas.length && !nearest.hasArea) review.push('工作区域待核实');
    if (outside && !unknown) excluded.push('超出最大工作距离');
    if ((max != null || prefs.preferredDistanceKm != null) && unknown) {
      if (prefs.unknownDistance === 'exclude') excluded.push('缺少距离信息');
      else if (max != null && prefs.unknownDistance === 'review') review.push('工作距离待核实');
    }
    if (options.length > 1 && (options.length !== allowed.length ||
        (max != null && options.some(p => p.distanceKm == null || p.distanceKm > max)))) {
      review.push('多处工作地点需核实实际到岗地址');
    }
  }
  return { distanceKm, nearestAddress: nearest?.address ?? null,
    nearby: prefs.preferredDistanceKm != null && distanceKm != null && distanceKm <= prefs.preferredDistanceKm,
    preferredArea: allowed.some(option => option.preferred && (max == null ||
      (option.distanceKm != null && option.distanceKm <= max))),
    excluded, review };
}
