import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  activateResume, currentResumeRow, defaultPrefs, effectivePrefs, employerKey, openStore,
  resumeText, saveSetting, setting, transaction,
} from '../.agents/skills/job-search/scripts/store.mjs';

export class ProfileError extends Error {
  constructor(message, status = 400, conflicts = []) {
    super(message);
    this.status = status;
    this.conflicts = conflicts;
  }
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
function onlyKeys(input, fields) {
  if (!isObject(input) || Object.keys(input).some(k => !fields.includes(k))) {
    throw new ProfileError('包含不支持的档案字段，请刷新页面后重试。');
  }
}

function localAttachment(directory, resume) {
  if (!resume?.file || !/^[0-9a-f]{64}$/.test(resume.sha256)) return null;
  const filename = basename(resume.file);
  if (!/^[0-9a-f]{64}(?:\.[a-z0-9_-]+)?$/i.test(filename) || !filename.startsWith(resume.sha256)) return null;
  const root = resolve(directory, 'resumes');
  const path = join(root, filename);
  if (path !== resolve(resume.file) || !existsSync(path) || dirname(realpathSync(path)) !== realpathSync(root)) return null;
  return path;
}

// Only the dedicated, on-demand profile request may read the resume. Keep it out
// of the statistics endpoint, generated HTML, logs and client-side persistence.
function view(db, directory) {
  const row = currentResumeRow(db);
  const stored = row && JSON.parse(row.body);
  const resume = stored ? {
    id: row.id, label: stored.label, facts: stored.facts ?? [], content: stored.content ?? '',
    createdAt: db.prepare('SELECT created_at FROM resumes WHERE id=?').get(row.id).created_at,
    attachment: localAttachment(directory, stored) ? basename(stored.originalName || '简历附件') : null,
    fileOutdated: Boolean(stored.fileOutdated),
  } : null;
  const preferences = effectivePrefs(db);
  const versions = Object.fromEntries(Object.entries(preferences)
    .map(([key, value]) => [key, digest(JSON.stringify(value))]));
  return { resume, preferences, versions, homeLabel: setting(db, 'dashboardHome', null)?.address ?? null };
}

export function readDashboardProfile(directory) {
  const db = openStore(DatabaseSync, directory);
  try {
    db?.exec('BEGIN');
    return view(db, directory);
  } finally { db?.close(); }
}

function validatedPreferences(db, changes) {
  if (changes.companies !== undefined) {
    if (!Array.isArray(changes.companies)) throw new ProfileError('请检查公司名单。');
    const names = new Set();
    for (const entry of changes.companies) {
      if (typeof entry?.name !== 'string' || !entry.name.trim()) throw new ProfileError('请填写公司名，或移除空白行。');
      const name = employerKey(entry.name);
      if (names.has(name)) throw new ProfileError('公司名单中有重名项，请合并后保存。');
      names.add(name);
    }
  }
  if (Object.hasOwn(changes, 'followupDays') && changes.followupDays == null
      || Object.hasOwn(changes, 'maxFollowups') && changes.maxFollowups == null) {
    throw new ProfileError('请填写跟进间隔和次数，或将次数设为 0 暂停跟进。');
  }
  return effectivePrefs(db, changes);
}

function revisedResume(db, input) {
  onlyKeys(input, ['id','content','label','facts']);
  if (typeof input.content !== 'string') throw new ProfileError('请填写简历正文。');
  const previous = currentResumeRow(db);
  const original = previous ? JSON.parse(previous.body) : {};
  const content = input.content.trim();
  if (!content && (original.content || !original.file)) throw new ProfileError('请保留简历正文。');
  const next = resumeText({ ...input, content: content || null });
  if (original.file) {
    // The file path must always come from the active local record, never the browser.
    for (const key of ['file','originalName','sha256']) next[key] = original[key];
    if (original.fileOutdated || (original.content ?? '') !== content) next.fileOutdated = true;
  }
  return next;
}

export function saveDashboardProfile(directory, input) {
  onlyKeys(input, ['resume','preferences','versions']);
  const fields = Object.keys(defaultPrefs);
  const changes = input.preferences === undefined ? {} : input.preferences;
  onlyKeys(changes, fields);
  const keys = Object.keys(changes);
  if (!keys.length && !input.resume) throw new ProfileError('没有待保存的修改。');
  if (keys.length) onlyKeys(input.versions, fields);
  const db = openStore(DatabaseSync, directory, true);
  try {
    return transaction(db, () => {
      const current = view(db, directory);
      // Compare only the fields being written, under the SQLite write lock.
      const conflicts = keys.filter(key => input.versions[key] !== current.versions[key]);
      if (input.resume && input.resume.id !== (current.resume?.id ?? null)) conflicts.push('resume');
      if (conflicts.length) throw new ProfileError('其他窗口或聊天已修改同一项，本次没有覆盖。', 409, conflicts);
      let prefs, resume;
      try {
        if (keys.length) prefs = validatedPreferences(db, changes);
        if (input.resume) resume = revisedResume(db, input.resume);
      } catch (error) {
        if (error.code || error instanceof TypeError) throw new ProfileError('请检查档案内容和选项格式。');
        throw new ProfileError(error.message);
      }
      if (prefs) saveSetting(db, 'preferences', prefs);
      if (resume) activateResume(db, resume);
      return view(db, directory);
    });
  } finally { db.close(); }
}

export function currentAttachment(directory, id) {
  const db = openStore(DatabaseSync, directory);
  try {
    const row = currentResumeRow(db);
    if (!row || !id || id !== row.id) throw new ProfileError('当前简历已变化，请重新读取。', 409);
    const record = JSON.parse(row.body);
    const path = localAttachment(directory, record);
    if (!path) throw new ProfileError('没有可下载的本地原件。', 404);
    const bytes = readFileSync(path);
    if (digest(bytes) !== record.sha256) throw new ProfileError('附件校验没有通过。', 409);
    return bytes;
  } finally { db?.close(); }
}
