import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  companySizeBands, currentResumeRow, dataRevision, defaultPrefs, editProfile, openStore, profileFields, reviseResume,
  resumeText, resumeVersion, resumeVersions, restoreResume, setting,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { previewSelection } from '../.agents/skills/jobtrail/scripts/insights.mjs';
import { describeSearch, manualApplyRequiredFields, manualApplyStatus } from '../.agents/skills/jobtrail/scripts/profile.mjs';
import { jobCard } from './snapshot.mjs';
import { formattedBlocks, validTypography } from './resume-format.mjs';
import { extractPdfText, ResumePdfError } from './resume-pdf.mjs';
import { greetingFields, greetingStyles } from '../.agents/skills/jobtrail/scripts/greetings.mjs';
import { workScheduleLabels } from '../.agents/skills/jobtrail/scripts/work-schedule.mjs';
import { allowedReviewCategoryLabels } from '../.agents/skills/jobtrail/scripts/review-reasons.mjs';

export class ProfileError extends Error {
  constructor(message, status = 400, conflicts = []) {
    super(message);
    this.status = status;
    this.conflicts = conflicts;
  }
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const preferenceFields = [...Object.keys(defaultPrefs), 'manualApply'];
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
function resumeView(directory, row) {
  const stored = row && JSON.parse(row.body);
  return stored ? {
    id: row.id, label: stored.label, facts: stored.facts ?? [], content: stored.content ?? '',
    createdAt: row.createdAt,
    ...(stored.format ? {format:stored.format} : {}),
    ...(stored.typography ? {typography:stored.typography} : {}),
    attachment: localAttachment(directory, stored) ? basename(stored.originalName || '简历附件') : null,
    fileOutdated: Boolean(stored.fileOutdated),
  } : null;
}

function view(db, directory) {
  const current = currentResumeRow(db);
  const resume = current ? resumeView(directory, resumeVersion(db, current.id)) : null;
  const {preferences,versions,accounts} = profileFields(db);
  // The editor can reselect a platform. Show its existing account binding
  // before save, even while it is outside the saved search scope.
  const policy = manualApplyStatus(db, { ...preferences, platforms:accounts.map(a => a.platform) });
  const manualApplyAccounts = accounts.map(({platform,label}) =>
    ({platform,label,authorized:policy.platforms.includes(platform)}));
  return { dataRevision:dataRevision(db), resume, history: resumeVersions(db), preferences:{ ...preferences, manualApply:policy.mode }, manualApplyAccounts,
    manualApplyRequiredFields, manualApplyPausedReason:policy.pausedReason ?? null,
    search: describeSearch(preferences), versions, greetingFields, greetingStyles, workScheduleLabels, companySizeBands, allowedReviewCategoryLabels,
    homeLabel: setting(db, 'dashboardHome', null)?.address ?? null };
}

export function readVersion(directory, id) {
  const db = openStore(DatabaseSync, directory);
  try {
    const row = id?.trim() && resumeVersion(db, id);
    if (!row) throw new ProfileError('找不到这个简历版本。', 404);
    return resumeView(directory, row);
  } finally { db?.close(); }
}

export function restoreVersion(directory, input) {
  onlyKeys(input, ['currentId', 'id', 'confirm']);
  const db = openStore(DatabaseSync, directory, true);
  try {
    const version = typeof input.id === 'string' && input.id.trim() && resumeVersion(db, input.id);
    if (!version) throw new ProfileError('找不到这个简历版本。', 404);
    const resume = JSON.parse(version.body);
    if (resume.file && !localAttachment(directory, resume)) throw new ProfileError('这个版本的附件已不可用。');
    try {
      restoreResume(db, input);
    } catch (error) {
      if (currentResumeRow(db)?.id !== input.currentId) {
        throw new ProfileError('当前简历已变化，请重新读取后再恢复。', 409, ['resume']);
      }
      throw new ProfileError(error.code ? '未能恢复简历，请检查本地原件。' : error.message);
    }
    db.exec('BEGIN');
    return view(db, directory);
  } finally { db.close(); }
}

export function previewPreferences(directory, input) {
  onlyKeys(input, ['preferences']);
  onlyKeys(input.preferences, preferenceFields);
  const { manualApply, ...filters } = input.preferences;
  const db = openStore(DatabaseSync, directory);
  try {
    db?.exec('BEGIN');
    try {
      const { before, after, rows, search, exclusions } = previewSelection(db, filters);
      return { before, after, search, exclusions, jobs: rows.map(jobCard) };
    } catch (error) {
      throw new ProfileError(error.code || error instanceof TypeError ? '请检查偏好格式。' : error.message);
    }
  } finally { db?.close(); }
}

export function readDashboardProfile(directory) {
  const db = openStore(DatabaseSync, directory);
  try {
    db?.exec('BEGIN');
    return view(db, directory);
  } finally { db?.close(); }
}

// Browser-only checks cover editor layout and prevent clients supplying paths.
function revisedResume(previous, input, fromPdf) {
  onlyKeys(input, ['id','content','label','facts','pdfDraft','format','typography']);
  if (typeof input.content !== 'string' || !input.content.trim()) throw new ProfileError('请保留简历正文。');
  const next = resumeText(input);
  if (input.format !== undefined) {
    formattedBlocks(input.content,input.format);
    next.content = input.content;
    next.format = input.format;
  }
  if (input.typography !== undefined) {
    onlyKeys(input.typography,['theme','density','size']);
    if (!validTypography(input.typography)) throw new ProfileError('请核对字号、行距和配色。');
    next.typography = input.typography;
  }
  return reviseResume(previous,next,fromPdf);
}

export function saveDashboardProfile(directory, input, fromPdf = null) {
  onlyKeys(input, ['resume','preferences','versions']);
  const preferences = input.preferences === undefined ? {} : input.preferences;
  onlyKeys(preferences,preferenceFields);
  const keys = Object.keys(preferences);
  if (!keys.length && !input.resume) throw new ProfileError('没有待保存的修改。');
  if (keys.length) onlyKeys(input.versions,preferenceFields);
  const db = openStore(DatabaseSync,directory,true);
  try {
    return editProfile(db,{
      preferences, versions:input.versions,
      currentId:input.resume?.id ?? null,
      resume:input.resume && (previous=>revisedResume(previous,input.resume,fromPdf)),
    },()=>view(db,directory));
  } catch (error) {
    if (error instanceof ProfileError) throw error;
    if (error.conflicts) throw new ProfileError(error.message,409,error.conflicts);
    throw new ProfileError(error.code || error instanceof TypeError ? '请检查档案内容和选项格式。' : error.message);
  } finally { db.close(); }
}

export function currentAttachment(directory, id, { history = false } = {}) {
  const db = openStore(DatabaseSync, directory);
  try {
    const row = history ? id?.trim() && resumeVersion(db, id) : currentResumeRow(db);
    if (history && !row) throw new ProfileError('找不到这个简历版本。', 404);
    if (!row || !id || id !== row.id) throw new ProfileError('当前简历已变化，请重新读取。', 409);
    const record = JSON.parse(row.body);
    const path = localAttachment(directory, record);
    if (!path) throw new ProfileError('没有可下载的本地原件。', 404);
    const bytes = readFileSync(path);
    if (digest(bytes) !== record.sha256) throw new ProfileError('附件校验没有通过。', 409);
    return bytes;
  } finally { db?.close(); }
}

export async function readCurrentResumePdfText(directory, id) {
  const bytes = currentAttachment(directory, id);
  try {
    return { id, ...await extractPdfText(bytes) };
  } catch (error) {
    if (error instanceof ResumePdfError) throw new ProfileError(error.message);
    throw error;
  }
}
