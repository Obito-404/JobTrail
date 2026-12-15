import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { listPipeline, openStore } from '../.agents/skills/job-search/scripts/store.mjs';
import { saveThreadSettings } from '../.agents/skills/job-search/scripts/followups.mjs';
import { saveCompany } from '../.agents/skills/job-search/scripts/profile.mjs';
import { dashboardTemplate, dataDirectory, readSnapshot, recordKey } from './snapshot.mjs';
import { createMapService, MapError } from './map-service.mjs';
import { currentAttachment, ProfileError, readDashboardProfile, saveDashboardProfile } from './profile-service.mjs';

export const dashboardPort = 47680;
export const databaseIdentity = directory => createHash('sha256').update(directory).digest('hex').slice(0, 20);

const assets = {
  '/': ['index.html', 'text/html'],
  '/index.html': ['index.html', 'text/html'],
  '/board.css': ['board.css', 'text/css'],
  '/board.js': ['board.js', 'text/javascript'],
  '/profile.js': ['profile.js', 'text/javascript'],
  '/profile.css': ['profile.css', 'text/css'],
  '/nearby.js': ['nearby.js', 'text/javascript'],
  '/node_modules/vue/dist/vue.global.prod.js': ['node_modules/vue/dist/vue.global.prod.js', 'text/javascript'],
  '/node_modules/leaflet/dist/leaflet.js': ['node_modules/leaflet/dist/leaflet.js', 'text/javascript'],
  '/node_modules/leaflet/dist/leaflet.css': ['node_modules/leaflet/dist/leaflet.css', 'text/css'],
};

async function jsonBody(req, limit = 16_384) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new MapError('需要 JSON 数据。', 415);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new MapError('提交的数据过长。', 413);
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // Invalid request data is reported by the handler.
  }
  throw new MapError('无法读取提交的数据。');
}

function json(res, body, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

export function createDashboardServer(directory) {
  const map = createMapService(directory);
  let places = new Map();

  function dashboard() {
    const snapshot = readSnapshot(directory);
    places = new Map(snapshot.workplaceJobs.flatMap(job =>
      job.places.map(place => [place.id, { ...place, city: job.city }])));
    return snapshot;
  }

  function getPlace(id) {
    if (!places.has(id)) dashboard();
    const place = places.get(id);
    if (!place) throw new MapError('这个工作地点已不在本地岗位中。', 404);
    return place;
  }

  function changeRecord(input) {
    const db = openStore(DatabaseSync, directory, true);
    try {
      const item = listPipeline(db, null, null, []).find(row => recordKey(row) === input.key);
      if (!item) throw new MapError('这条记录已变化，请刷新后重试。', 409);
      if (input.action === 'company' && item.company && item.company === input.company
        && ['blocked','avoid','prefer','remove'].includes(input.mode)) {
        saveCompany(db, { name: item.company, mode: input.mode });
      } else if (input.action === 'stop' && item.threadId && typeof input.stopped === 'boolean') {
        saveThreadSettings(db, { ...item, stopped: input.stopped });
      } else {
        throw new MapError('请核对所选公司或会话。');
      }
    } finally { db.close(); }
    return dashboard();
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https://tile.openstreetmap.org",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; '));
    try {
      const host = '127.0.0.1:' + server.address().port;
      const origin = 'http://' + host;
      if (req.headers.host !== host) return json(res, { error: '请从本机看板地址打开。' }, 403);
      const url = new URL(req.url, origin);
      const path = url.pathname;
      if (path === '/api/profile' || path === '/api/profile/attachment') {
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        if (req.headers['x-jobtrail-profile'] !== '1' || (req.headers.origin && req.headers.origin !== origin)
          || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) {
          return json(res, { error: '请从本机看板打开档案。' }, 403);
        }
        if (req.method === 'GET' && path === '/api/profile') return json(res, readDashboardProfile(directory));
        if (req.method === 'GET') {
          const bytes = currentAttachment(directory, url.searchParams.get('id'));
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment' });
          return res.end(bytes);
        }
        if (req.method === 'POST' && path === '/api/profile' && req.headers.origin === origin) {
          return json(res, saveDashboardProfile(directory, await jsonBody(req, 512 * 1024)));
        }
        return json(res, { error: '请从本机看板修改档案。' }, 403);
      }

      if (req.method === 'GET') {
        if (path === '/api/health') return json(res, { app: 'jobtrail-dashboard', database: databaseIdentity(directory) });
        if (path === '/api/dashboard') return json(res, dashboard());
        if (path === '/api/map') return json(res, map.state());
        const asset = Object.hasOwn(assets, path) ? assets[path] : null;
        if (asset) {
          const [name, type] = asset;
          // The generated offline snapshot may belong to another --data-dir.
          const body = await readFile(name === 'index.html' ? dashboardTemplate : new URL('./' + name, import.meta.url));
          res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
          return res.end(body);
        }
      }

      if (req.method === 'POST' && (path.startsWith('/api/map/') || path === '/api/record')) {
        if (req.headers.origin !== origin) return json(res, { error: '请从本机看板操作。' }, 403);
        const input = await jsonBody(req);
        if (path === '/api/record') return json(res, changeRecord(input));
        if (path === '/api/map/home') return json(res, map.saveHome(input));
        if (path === '/api/map/key') return json(res, map.saveKey(input));
        if (path === '/api/map/search') return json(res, { matches: await map.searchAddress(input) });
        if (path === '/api/map/locate') return json(res, { point: await map.locateWorkplace(getPlace(input.id)) });
        if (path === '/api/map/pin') return json(res, { point: map.pinWorkplace(getPlace(input.id), input) });
      }
      return json(res, { error: '页面或数据入口不存在。' }, 404);
    } catch (error) {
      if (error instanceof ProfileError) return json(res, { error: error.message, conflicts: error.conflicts }, error.status);
      if (error instanceof MapError) return json(res, { error: error.message }, error.status);
      return json(res, { error: '本地看板暂时无法读取数据，请重新打开。' }, 500);
    }
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { 'data-dir': { type: 'string' }, port: { type: 'string' } } });
  const port = values.port === undefined ? dashboardPort : Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid dashboard port.');
  const server = createDashboardServer(dataDirectory(values['data-dir']));
  server.listen(port, '127.0.0.1', () => {
    process.stdout.write('http://127.0.0.1:' + server.address().port + '/\n');
  });
}
