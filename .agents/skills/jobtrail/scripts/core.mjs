import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { platforms } from './platforms.mjs';

export const defaultPrefs = {
  locations: [], roles: [], monthlyMinCny: null, monthlyMaxCny: null, doubleWeekend: 'any', schedule: null, platforms: ['51job'],
  educationMax: null, companySize: null, required: [], preferred: [],
  allowReviewCategories: [],
  maxDistanceKm: null, preferredDistanceKm: null, unknownDistance: 'review',
  preferredAreas: [], excludedAreas: [], companies: [], followupDays: 3, maxFollowups: 2,
  greeting: { style: 'project', template: '' },
};
export const educationLabels = {
  middle_school: '初中', high_school: '高中或同等学历', associate: '大专',
  bachelor: '本科', master: '硕士', doctorate: '博士',
};
export const educationOrder = Object.keys(educationLabels);
export const educationChoices = ['any', ...educationOrder];
export const databaseName = 'jobs.sqlite';
export const historyKinds = ['apply', 'contact', 'resume_sent'];
export const replyStatuses = ['waiting', 'replied', 'unchecked'];
export const progressStages = ['waiting', 'talking', 'interview', 'rejected'];
export const employerKey = name => name?.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

// Content revisions belong to the database, not to a process or connection.
// A trigger runs in the writer's transaction, including on imports and restores.
// Scheduler heartbeats, counters and logs have their own live status endpoint.
function installRevisions(db) {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='data_revision'").get()) return;
  transaction(db, () => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS data_revision (id INTEGER PRIMARY KEY CHECK(id=1), token TEXT NOT NULL);
      INSERT OR IGNORE INTO data_revision VALUES (1,hex(randomblob(16)));
    `);
    for (const table of ['settings','resumes','jobs','actions','messages','job_progress','round_reports','dashboard_workplace_locations']) {
      for (const event of ['INSERT','UPDATE','DELETE']) {
        const row = event === 'DELETE' ? 'OLD' : 'NEW';
        const when = table === 'settings'
          ? `WHEN ${row}.name NOT IN ('workerLease','workerError','automationTraffic','automationState','loginLauncher')
              ${event === 'UPDATE' ? 'AND OLD.body IS NOT NEW.body' : ''}` : '';
        db.exec(`CREATE TRIGGER IF NOT EXISTS revision_${table}_${event} AFTER ${event} ON ${table}
          ${when} BEGIN UPDATE data_revision SET token=hex(randomblob(16)) WHERE id=1; END`);
      }
    }
  });
}

export function dataRevision(db) {
  if (!db) return 'empty';
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='data_revision'").get()) return 'legacy';
  return db.prepare('SELECT token FROM data_revision WHERE id=1').get().token;
}

export function openStore(DatabaseSync, directory, write = false) {
  const path = join(directory, databaseName);
  if (!write && !existsSync(path)) return null;
  if (write) mkdirSync(directory, { recursive: true });

  const db = new DatabaseSync(path, { readOnly: !write });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    if (write) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS dashboard_workplace_locations (id TEXT PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS automation_events (
          seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, at TEXT NOT NULL,
          platform TEXT, kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS automation_events_by_run ON automation_events(run_id,seq);
        CREATE TABLE IF NOT EXISTS resumes (id TEXT PRIMARY KEY, body TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS jobs (
          platform TEXT NOT NULL, job_id TEXT NOT NULL, body TEXT NOT NULL,
          first_seen TEXT NOT NULL, last_seen TEXT NOT NULL,
          PRIMARY KEY (platform, job_id)
        );
        CREATE TABLE IF NOT EXISTS actions (
          id INTEGER PRIMARY KEY, platform TEXT NOT NULL, account TEXT NOT NULL,
          kind TEXT NOT NULL, target TEXT NOT NULL, operation TEXT NOT NULL,
          body TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending', 'verified', 'failed')),
          evidence TEXT, local_day TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS actions_unresolved_or_verified
        ON actions (platform, account, kind, target, operation) WHERE status <> 'failed';
        CREATE UNIQUE INDEX IF NOT EXISTS actions_uid ON actions(json_extract(body,'$.actionUid'));
        CREATE INDEX IF NOT EXISTS actions_pending ON actions(platform) WHERE status='pending';
        CREATE TABLE IF NOT EXISTS operation_requests (
          scope TEXT NOT NULL, request_id TEXT NOT NULL, digest TEXT NOT NULL, reference TEXT NOT NULL,
          PRIMARY KEY(scope, request_id)
        );
        CREATE TABLE IF NOT EXISTS messages (
          platform TEXT NOT NULL, account TEXT NOT NULL, thread TEXT NOT NULL,
          message_id TEXT NOT NULL, body TEXT NOT NULL, sent_at TEXT NOT NULL,
          PRIMARY KEY (platform, account, thread, message_id)
        );
        CREATE TABLE IF NOT EXISTS job_progress (
          platform TEXT NOT NULL, account TEXT NOT NULL, target TEXT NOT NULL,
          job_id TEXT, thread_id TEXT, body TEXT NOT NULL,
          PRIMARY KEY (platform, account, target)
        );
        CREATE TABLE IF NOT EXISTS round_reports (
          kind TEXT NOT NULL CHECK (kind IN ('search', 'apply')), round_id TEXT NOT NULL,
          local_day TEXT NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL, body TEXT NOT NULL,
          PRIMARY KEY (kind, round_id)
        );
        CREATE INDEX IF NOT EXISTS round_reports_day ON round_reports (local_day, kind, updated_at);
        CREATE INDEX IF NOT EXISTS round_reports_latest ON round_reports (kind, updated_at);
        CREATE TABLE IF NOT EXISTS search_sessions (
          round_id TEXT PRIMARY KEY, finished INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL
        );
      `);
      installRevisions(db);
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Object key order is irrelevant, but repeated items and array order are meaningful.
export function fingerprint(value) {
  const text = JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
  return createHash('sha256').update(text).digest('hex');
}

// Called inside the same write transaction as the operation. Store only a digest and
// the durable reference, never a second copy of a resume, message or authorization.
export function operationRequest(db, scope, input) {
  if (input.requestId === undefined) return null;
  const {requestId, ...payload} = input;
  const key = requiredString(requestId, 'requestId');
  if (key.length > 200) throw new Error('requestId 最多 200 个字符');
  const digest = fingerprint(payload);
  const previous = db.prepare('SELECT digest,reference FROM operation_requests WHERE scope=? AND request_id=?').get(scope,key);
  if (previous && previous.digest !== digest) throw new Error('同一 requestId 的内容已变化，请核对原请求');
  return {
    reference: previous?.reference,
    save(reference) {
      db.prepare('INSERT INTO operation_requests(scope,request_id,digest,reference) VALUES(?,?,?,?)')
        .run(scope,key,digest,reference);
    },
  };
}

// A compound edit can call a standalone writer after validating the target.
// Keep the same write lock from the first lookup through the final mutation.
const writing = new WeakSet();
export function transaction(db, work) {
  const nested = writing.has(db);
  db.exec(nested ? 'SAVEPOINT jobtrail_edit' : 'BEGIN IMMEDIATE');
  writing.add(db);
  try {
    const result = work();
    db.exec(nested ? 'RELEASE jobtrail_edit' : 'COMMIT');
    return result;
  } catch (error) {
    db.exec(nested ? 'ROLLBACK TO jobtrail_edit; RELEASE jobtrail_edit' : 'ROLLBACK');
    throw error;
  } finally {
    if (!nested) writing.delete(db);
  }
}

export function requiredString(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`填写 ${field}`);
  return value.trim();
}

export function webUrl(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!/^https?:\/\/\S+$/i.test(text)) return null;
  try {
    const url = new URL(text);
    return url.username || url.password ? null : text;
  } catch {
    return null;
  }
}

export function requiredWebUrl(value, field) {
  const url = webUrl(value);
  if (!url) throw new Error(`${field} 应为有效的 HTTP 或 HTTPS 网页链接`);
  return url;
}

export function platformId(value) {
  if (typeof value !== 'string' || !Object.hasOwn(platforms, value)) {
    throw new Error(`平台使用 ${Object.keys(platforms).join('、')}`);
  }
  return value;
}

export function stringList(value, field) {
  if (!Array.isArray(value)) throw new Error(`${field} 应为文本列表`);
  return [...new Set(value.map(item => requiredString(item, field)))];
}

export function choice(value, options, field) {
  if (!options.includes(value)) throw new Error(`${field} 可选 ${options.join('、')}`);
  return value;
}

export function nonnegativeInteger(value, field) {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw new Error(`${field} 应为非负整数或 null`);
  return value;
}

export function employeeRange(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('公司人数应填写上下限对象');

  const minEmployees = nonnegativeInteger(value.minEmployees ?? null, '公司人数下限');
  const maxEmployees = nonnegativeInteger(value.maxEmployees ?? null, '公司人数上限');
  if (minEmployees === null && maxEmployees === null) return null;
  if (minEmployees !== null && maxEmployees !== null && minEmployees > maxEmployees) {
    throw new Error('公司人数下限不能超过上限');
  }
  return { minEmployees, maxEmployees };
}

export const companySizeBands = [
  { id: '0-20', label: '0-20人', minEmployees: 0, maxEmployees: 20 },
  { id: '20-99', label: '20-99人', minEmployees: 20, maxEmployees: 99 },
  { id: '100-499', label: '100-499人', minEmployees: 100, maxEmployees: 499 },
  { id: '500-999', label: '500-999人', minEmployees: 500, maxEmployees: 999 },
  { id: '1000-9999', label: '1000-9999人', minEmployees: 1000, maxEmployees: 9999 },
  { id: '10000+', label: '10000人以上', minEmployees: 10000, maxEmployees: null },
];

export function companySizePreference(value) {
  if (value === null) return null;
  const mode = choice(value?.mode, ['any', 'prefer', 'require'], '公司人数条件');
  if (mode === 'any') return { mode };

  if (Object.hasOwn(value, 'bands')) {
    const ids = companySizeBands.map(band => band.id);
    if (!Array.isArray(value.bands) || !value.bands.length) throw new Error('至少选择一个公司规模');
    const selected = value.bands.map(id => choice(id, ids, '公司规模'));
    return { mode, bands: ids.filter(id => selected.includes(id)) };
  }
  const range = employeeRange(value);
  if (!range) throw new Error('公司人数条件至少填写一项人数下限或上限');
  return { mode, ...range };
}

export function formatCompanySize(size) {
  if (!size) return '未设置';
  if (size.mode === 'any') return '不限';
  const { minEmployees, maxEmployees } = size;
  const range = size.bands ? companySizeBands.filter(band => size.bands.includes(band.id)).map(band => band.label).join('、')
    : minEmployees == null ? `${maxEmployees} 人以内` : maxEmployees == null ? `${minEmployees} 人及以上`
      : minEmployees === maxEmployees ? `${minEmployees} 人` : `${minEmployees}–${maxEmployees} 人`;
  return size.mode === 'require' ? `只看 ${range}` : `${range}优先`;
}

export function setting(db, name, fallback) {
  const row = db?.prepare('SELECT body FROM settings WHERE name = ?').get(name);
  return row ? JSON.parse(row.body) : fallback;
}

export function saveSetting(db, name, body) {
  db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET body = excluded.body')
    .run(name, JSON.stringify(body));
}

export const chinaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });

export function now() {
  const time = new Date();
  return { iso: time.toISOString(), localDay: chinaDate.format(time) };
}

export function calendarDate(value, field) {
  const text = requiredString(value, field);
  const date = new Date(text + 'T00:00:00.000Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new Error(`${field}应为有效的 YYYY-MM-DD`);
  }
  return text;
}

export function timestamp(value, field) {
  const text = requiredString(value, field);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(text)) {
    throw new Error(`${field}应为带时区的 ISO 时间`);
  }
  calendarDate(text.slice(0, 10), field);
  const time = new Date(text);
  if (!Number.isFinite(time.getTime())) throw new Error(`${field}应为有效时间`);
  return time.toISOString();
}

export function linkedMetadata(input) {
  const metadata = {};
  for (const field of ['company', 'title', 'recruiter']) {
    if (input[field] != null) metadata[field] = requiredString(input[field], field);
  }
  for (const field of ['jobUrl', 'companyUrl', 'threadUrl', 'sourceUrl']) {
    if (input[field] != null) metadata[field] = requiredWebUrl(input[field], field);
  }
  return metadata;
}
