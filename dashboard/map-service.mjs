import { DatabaseSync } from 'node:sqlite';
import gcoord from 'gcoord';
import { openStore } from '../.agents/skills/job-search/scripts/store.mjs';

const HOME = 'dashboardHome';
const AMAP_KEY = 'dashboardAmapKey';
const pointTable = 'dashboard_workplace_locations';
const preciseLevels = new Set(['门牌号', '兴趣点', '道路交叉路口', '楼栋', '单元号', '房间号', '建筑物', '小区', 'POI']);

export class MapError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function clean(value, max = 320) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function point(value) {
  const { lat, lng } = value ?? {};
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new MapError('请选择有效的地图位置。');
  }
  return { lat, lng };
}

function setting(db, name) {
  const row = db?.prepare('SELECT body FROM settings WHERE name = ?').get(name);
  return row ? JSON.parse(row.body) : null;
}

function pointsExist(db) {
  return Boolean(db?.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(pointTable));
}

function workplace(db, id) {
  if (!pointsExist(db)) return null;
  const row = db.prepare('SELECT body FROM dashboard_workplace_locations WHERE id = ?').get(id);
  return row ? JSON.parse(row.body) : null;
}

export async function geocode(address, city, key, request = fetch) {
  if (!key) throw new MapError('请先在地图设置中保存高德 Web 服务 Key。', 409);
  const url = new URL('https://restapi.amap.com/v3/geocode/geo');
  url.search = new URLSearchParams({ address, key, output: 'JSON' }).toString();
  if (city) url.searchParams.set('city', city);

  let body;
  try {
    const response = await request(url, { signal: AbortSignal.timeout(9000) });
    if (!response.ok) throw new Error('Geocoder response failed');
    body = await response.json();
  } catch {
    throw new MapError('高德地址查询暂时不可用，请稍后重试。', 502);
  }
  if (String(body?.status) !== '1') {
    const message = String(body?.info ?? '');
    if (/KEY|SIGNATURE|SERVICE_NOT_AVAILABLE|IP_QUERY_OVER_LIMIT/.test(message)) {
      throw new MapError('高德拒绝了请求，请检查 Web 服务 Key 和额度。', 422);
    }
    throw new MapError('高德本次未返回定位结果，请稍后重试。', 502);
  }

  const results = new Map();
  for (const item of Array.isArray(body.geocodes) ? body.geocodes : []) {
    if (!preciseLevels.has(item.level) || typeof item.location !== 'string') continue;
    const parts = item.location.split(',');
    if (parts.length !== 2 || parts.some(part => !part.trim())) continue;
    const [sourceLng, sourceLat] = parts.map(Number);
    if (!Number.isFinite(sourceLng) || !Number.isFinite(sourceLat) ||
        Math.abs(sourceLng) > 180 || Math.abs(sourceLat) > 90) continue;
    const [lng, lat] = gcoord.transform([sourceLng, sourceLat], gcoord.GCJ02, gcoord.WGS84);
    results.set(item.location, { ...point({ lat, lng }), label: clean(item.formatted_address) || address });
  }
  return [...results.values()];
}

export function createMapService(directory, { request = fetch } = {}) {
  let queue = Promise.resolve();
  let lastRequest = 0;

  function withDatabase(write, work) {
    const db = openStore(DatabaseSync, directory, write);
    try {
      return work(db);
    } finally {
      db?.close();
    }
  }

  function currentKey(db) {
    return process.env.JOBTRAIL_AMAP_KEY?.trim() || setting(db, AMAP_KEY) || '';
  }

  function saveSetting(name, value) {
    withDatabase(true, db => db.prepare(
      'INSERT INTO settings (name, body) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET body = excluded.body',
    ).run(name, JSON.stringify(value)));
  }

  function savePoint(id, value, replace = true) {
    return withDatabase(true, db => {
      db.exec('CREATE TABLE IF NOT EXISTS dashboard_workplace_locations (id TEXT PRIMARY KEY, body TEXT NOT NULL)');
      const write = replace
        ? 'ON CONFLICT(id) DO UPDATE SET body = excluded.body'
        : 'ON CONFLICT(id) DO NOTHING';
      db.prepare('INSERT INTO dashboard_workplace_locations (id, body) VALUES (?, ?) ' + write)
        .run(id, JSON.stringify(value));
      return workplace(db, id);
    });
  }

  function locate(address, city = '', id = null) {
    const operation = queue.then(async () => {
      const existing = id ? withDatabase(false, db => workplace(db, id)) : null;
      if (existing) return existing;
      const key = withDatabase(false, currentKey);
      const delay = Math.max(0, 250 - (Date.now() - lastRequest));
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      lastRequest = Date.now();
      const matches = await geocode(address, city, key, request);
      if (!id) return matches;
      if (matches.length !== 1) return null;
      return savePoint(id, { ...matches[0], source: 'amap' }, false);
    });
    queue = operation.catch(() => {});
    return operation;
  }

  return {
    state() {
      return withDatabase(false, db => ({
        home: setting(db, HOME),
        keyConfigured: Boolean(currentKey(db)),
        points: pointsExist(db) ? Object.fromEntries(db.prepare(
          'SELECT id, body FROM dashboard_workplace_locations',
        ).all().map(row => [row.id, JSON.parse(row.body)])) : {},
      }));
    },
    saveHome(input) {
      const home = { ...point(input), address: clean(input.address) || '家', updatedAt: new Date().toISOString() };
      saveSetting(HOME, home);
      return home;
    },
    saveKey(input) {
      const key = clean(input.key, 100);
      if (!/^[A-Za-z0-9_-]+$/.test(key)) throw new MapError('请输入高德 Web 服务 Key。');
      saveSetting(AMAP_KEY, key);
      return { keyConfigured: true };
    },
    searchAddress(input) {
      const address = clean(input.address);
      if (!address) throw new MapError('请输入详细住址。');
      return locate(address);
    },
    locateWorkplace(place) {
      const address = clean(place.address);
      return address ? locate(address, clean(place.city, 60), place.id) : null;
    },
    pinWorkplace(place, input) {
      return savePoint(place.id, { ...point(input), label: place.address ?? '地图标记', source: 'manual' });
    },
  };
}
