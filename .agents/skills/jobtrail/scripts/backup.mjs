import { backup, DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { win32, join, resolve } from 'node:path';
import { databaseName, openStore, saveSetting, setting, transaction } from './store.mjs';

const tables = ['settings', 'resumes', 'jobs', 'actions', 'messages', 'job_progress'];
const locations = 'dashboard_workplace_locations';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const validId = /^[0-9TZ-]+-[a-f0-9]{8}$/;

function verify(db) {
  if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('数据库校验失败');
  for (const table of tables) db.prepare('SELECT * FROM ' + table + ' LIMIT 0').all();
}

// win32.basename accepts both Windows and POSIX separators in backups from other machines.
function attachments(db, directory) {
  const files = new Map();
  for (const row of db.prepare('SELECT id, body FROM resumes').all()) {
    const resume = JSON.parse(row.body);
    if (!resume.file) continue;
    const file = win32.basename(resume.file);
    if (!/^[0-9a-f]{64}(?:\.[a-z0-9_-]+)?$/i.test(file) || !file.startsWith(resume.sha256)) {
      throw new Error('简历附件名称和校验值不一致');
    }
    const path = join(directory, 'resumes', file);
    const bytes = readFileSync(path);
    if (hash(bytes) !== resume.sha256) throw new Error('简历附件已损坏');
    files.set(file, bytes);
  }
  return files;
}

export async function backupStore(directory) {
  const db = openStore(DatabaseSync, directory);
  if (!db) throw new Error('本地还没有数据库');
  const createdAt = new Date().toISOString();
  const id = createdAt.replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8);
  const path = join(directory, 'backups', id);
  const target = join(path, databaseName);
  try {
    mkdirSync(join(path, 'resumes'), { recursive: true });
    await backup(db, target);
  } finally { db.close(); }
  const copy = new DatabaseSync(target, { readOnly: true });
  let files;
  try {
    verify(copy);
    files = attachments(copy, directory);
    for (const [name, bytes] of files) writeFileSync(join(path, 'resumes', name), bytes, { flag: 'wx' });
  } finally { copy.close(); }
  const manifest = { version: 1, id, createdAt, attachments: files.size, sha256: hash(readFileSync(target)) };
  writeFileSync(join(path, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
  return { ...manifest, path };
}

export function listBackups(directory) {
  const parent = join(directory, 'backups');
  if (!existsSync(parent)) return [];
  return readdirSync(parent).filter(id => validId.test(id)).sort().reverse().flatMap(id => {
    try {
      const { createdAt, attachments } = JSON.parse(readFileSync(join(parent, id, 'manifest.json'), 'utf8'));
      return [{ id, createdAt, attachments }];
    } catch { return []; }
  });
}

export async function restoreStore(directory, { id, confirm }) {
  if (typeof id !== 'string' || !validId.test(id) || confirm !== true) throw new Error('请指定备份 id 并确认恢复');
  const path = join(directory, 'backups', id);
  const manifest = JSON.parse(readFileSync(join(path, 'manifest.json'), 'utf8'));
  const source = join(path, databaseName);
  if (manifest.id !== id || manifest.version !== 1 || hash(readFileSync(source)) !== manifest.sha256) {
    throw new Error('备份校验失败，未恢复');
  }
  const copy = new DatabaseSync(source, { readOnly: true });
  let files;
  try {
    verify(copy);
    files = attachments(copy, path);
  } finally { copy.close(); }
  const previous = existsSync(join(directory, databaseName)) ? await backupStore(directory) : null;
  mkdirSync(join(directory, 'resumes'), { recursive: true });
  for (const [name, bytes] of files) {
    const target = join(directory, 'resumes', name);
    if (!existsSync(target)) writeFileSync(target, bytes, { flag: 'wx' });
    else if (hash(readFileSync(target)) !== hash(bytes)) throw new Error('本地附件冲突，未覆盖');
  }
  const db = openStore(DatabaseSync, directory, true);
  let missingReceipts = 0;
  try {
    db.prepare('ATTACH DATABASE ? AS saved').run(source);
    transaction(db, () => {
      // Registration belongs to this machine, never to the imported database.
      const localLogin = setting(db, 'loginLauncher', false);
      const locallyPaused = setting(db,'outbound',null)?.paused;
      // Keep old numeric references out of circulation even across repeated restores.
      const highWater = Math.max(setting(db,'actionIdFloor',0),db.prepare('SELECT max(id) AS id FROM actions').get().id ?? 0);
      // A database rollback cannot undo a real send. Do not silently resume if
      // this backup lacks the evidence of an attempt made on this installation.
      missingReceipts = db.prepare(`SELECT count(*) AS n FROM main.actions a
        WHERE a.status <> 'failed' AND json_extract(a.body,'$.authorization') IS NOT 'history'
        AND (a.status='verified' OR json_extract(a.body,'$.dispatchedAt') IS NOT NULL OR json_extract(a.body,'$.verifyOnly')=1)
        AND NOT EXISTS (SELECT 1 FROM saved.actions b WHERE b.id=a.id AND b.status=a.status
          AND (b.body=a.body OR json_extract(b.body,'$.actionUid')=json_extract(a.body,'$.actionUid')))`).get().n;
      for (const table of tables) {
        db.exec('DELETE FROM main.' + table + '; INSERT INTO main.' + table + ' SELECT * FROM saved.' + table);
      }
      saveSetting(db, 'loginLauncher', localLogin);
      saveSetting(db,'actionIdFloor',Math.max(highWater,setting(db,'actionIdFloor',0)));
      const protect = db.prepare('UPDATE actions SET body=? WHERE id=?');
      for (const row of db.prepare("SELECT id,body FROM actions WHERE status='pending'").all()) {
        const action=JSON.parse(row.body);
        action.actionUid ??= randomUUID();
        action.verifyOnly = true;
        protect.run(JSON.stringify(action),row.id);
      }
      // Importing an older backup must not lift a local pause or revive
      // reservations prepared before the restore.
      const paused = locallyPaused || missingReceipts > 0 || setting(db,'outbound',null)?.paused || false;
      saveSetting(db,'outbound',{paused,revision:randomUUID()});
      const hasTable = (schema, table) => db.prepare("SELECT 1 FROM " + schema + ".sqlite_schema WHERE name=? AND type='table'").get(table);
      for (const table of ['round_reports','search_sessions','automation_events','operation_requests']) {
        db.exec('DELETE FROM main.' + table);
        if (hasTable('saved',table)) db.exec('INSERT INTO main.' + table + ' SELECT * FROM saved.' + table);
      }
      if (hasTable('main', locations)) db.exec('DELETE FROM main.' + locations);
      if (hasTable('saved', locations)) {
        db.exec('CREATE TABLE IF NOT EXISTS main.' + locations + ' (id TEXT PRIMARY KEY, body TEXT NOT NULL)');
        db.exec('INSERT INTO main.' + locations + ' SELECT * FROM saved.' + locations);
      }
      const update = db.prepare('UPDATE resumes SET body=? WHERE id=?');
      for (const row of db.prepare('SELECT id,body FROM resumes').all()) {
        const resume = JSON.parse(row.body);
        if (!resume.file) continue;
        resume.file = resolve(directory, 'resumes', win32.basename(resume.file));
        update.run(JSON.stringify(resume), row.id);
      }
      // Restoring a snapshot must never resume unattended sending.
      const plan = setting(db, 'automationPlan', null);
      if (plan) {
        plan.config.enabled = false;
        plan.config.startAtLogin = false;
        saveSetting(db, 'automationPlan', { ...plan, accounts: {}, revision: randomUUID() });
        const state = setting(db, 'automationState', { runs: [], last: {} });
        if (state.runs[0]?.status === 'running') state.runs[0].status = 'stopped';
        saveSetting(db, 'automationState', { ...state, issues: [],pending:[],checkpoints:{} });
        saveSetting(db, 'automationReviews', []);
        saveSetting(db, 'workerLease', null);
      }
      verify(db);
    });
    return { restored:id, previousBackup:previous?.id ?? null, ...(missingReceipts ? {
      missingReceipts, warning:'备份缺少本机已尝试或已核实的外发记录，已暂停所有外发。先核对平台历史并补录，再决定是否恢复外发。'
    } : {}) };
  } finally { db.close(); }
}
