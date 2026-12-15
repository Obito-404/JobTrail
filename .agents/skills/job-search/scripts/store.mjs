import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, isAbsolute, join } from 'node:path';
import { platforms } from './platforms.mjs';

export const defaultPrefs = {
  locations: [], roles: [], monthlyMinCny: null, doubleWeekend: 'any', platforms: ['51job'],
  educationMax: null, companySize: null, required: [], preferred: [],
};
export const educationLabels = {
  middle_school: '初中', high_school: '高中或同等学历', associate: '大专',
  bachelor: '本科', master: '硕士', doctorate: '博士',
};
const educationOrder = Object.keys(educationLabels);
const educationChoices = ['any', ...educationOrder];
export const databaseName = 'jobs.sqlite';
const activeResumeSetting = 'activeResumeId';
export const historyKinds = ['apply', 'contact', 'resume_sent'];
export const replyStatuses = ['waiting', 'replied', 'unchecked'];
export const progressStages = ['waiting', 'talking', 'interview', 'rejected'];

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
      `);
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function requiredString(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`填写 ${field}`);
  return value.trim();
}

function webUrl(value) {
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

function requiredWebUrl(value, field) {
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

function nonnegativeInteger(value, field) {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw new Error(`${field} 应为非负整数或 null`);
  return value;
}

function employeeRange(value) {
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

function companySizePreference(value) {
  if (value === null) return null;
  const mode = choice(value?.mode, ['any', 'prefer', 'require'], '公司人数条件');
  if (mode === 'any') return { mode };

  const range = employeeRange(value);
  if (!range) throw new Error('公司人数条件至少填写一项人数下限或上限');
  return { mode, ...range };
}

function setting(db, name, fallback) {
  const row = db?.prepare('SELECT body FROM settings WHERE name = ?').get(name);
  return row ? JSON.parse(row.body) : fallback;
}

function saveSetting(db, name, body) {
  db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET body = excluded.body')
    .run(name, JSON.stringify(body));
}

export function hasResumeDocument(resume) {
  return Boolean(resume?.content || (resume?.file && existsSync(resume.file)));
}

function currentResumeRow(db) {
  if (!db) return null;
  const activeId = setting(db, activeResumeSetting, null);
  const active = activeId ? db.prepare('SELECT id, body FROM resumes WHERE id = ?').get(activeId) : null;
  if (active) return active;
  const versions = db.prepare('SELECT id, body FROM resumes ORDER BY rowid DESC').all();
  return versions.find(version => hasResumeDocument(JSON.parse(version.body))) ?? versions[0] ?? null;
}

export function readProfile(db) {
  const row = currentResumeRow(db);
  const resumes = [];
  if (row) {
    const resume = JSON.parse(row.body);
    delete resume.online;
    resumes.push({ ...resume, id: row.id });
  }
  return {
    preferences: { ...defaultPrefs, ...setting(db, 'preferences', {}) },
    applyGrants: setting(db, 'applyGrants', []),
    replyGrants: setting(db, 'replyGrants', []),
    resumes,
  };
}

function normalizePrefs(prefs) {
  return {
    locations: stringList(prefs.locations, 'locations'),
    roles: stringList(prefs.roles, 'roles'),
    monthlyMinCny: nonnegativeInteger(prefs.monthlyMinCny, 'monthlyMinCny'),
    doubleWeekend: choice(prefs.doubleWeekend, ['any', 'prefer', 'require'], 'doubleWeekend'),
    platforms: stringList(prefs.platforms, 'platforms').map(platformId),
    educationMax: prefs.educationMax == null ? null : choice(prefs.educationMax, educationChoices, '岗位学历上限'),
    companySize: companySizePreference(prefs.companySize),
    required: stringList(prefs.required, 'required'),
    preferred: stringList(prefs.preferred, 'preferred'),
  };
}

function effectivePrefs(db, override) {
  return normalizePrefs({ ...defaultPrefs, ...setting(db, 'preferences', {}), ...override });
}

export function savePreferences(db, changes) {
  return transaction(db, () => {
    const prefs = effectivePrefs(db, changes);
    saveSetting(db, 'preferences', prefs);
    return prefs;
  });
}

export function saveResume(db, directory, input) {
  const label = requiredString(input.label, '简历版本名称');
  const facts = stringList(input.facts, '已确认的简历事实');
  if (!facts.length) throw new Error('至少填写一条已确认的简历事实');

  const resume = { label, facts };
  if (input.content != null) resume.content = requiredString(input.content, '已确认的简历正文');
  if (!resume.content && !input.file) throw new Error('提供用户已确认的简历正文或原件');
  if (input.file) {
    if (!isAbsolute(input.file) || !statSync(input.file).isFile()) throw new Error('使用简历原件的绝对文件路径');
    const content = readFileSync(input.file);
    const checksum = createHash('sha256').update(content).digest('hex');
    const folder = join(directory, 'resumes');
    mkdirSync(folder, { recursive: true });
    const attachment = join(folder, checksum + extname(input.file));
    if (!existsSync(attachment) || createHash('sha256').update(readFileSync(attachment)).digest('hex') !== checksum) {
      // Publish a complete snapshot before referencing it from SQLite.
      const temporary = attachment + '.' + randomUUID() + '.tmp';
      try {
        writeFileSync(temporary, content, { flag: 'wx' });
        renameSync(temporary, attachment);
      } finally {
        rmSync(temporary, { force: true });
      }
    }
    resume.file = attachment;
    resume.originalName = basename(input.file);
    resume.sha256 = checksum;
  }
  const body = JSON.stringify(resume);
  const id = createHash('sha256').update(body).digest('hex').slice(0, 20);
  return transaction(db, () => {
    const previousId = currentResumeRow(db)?.id ?? null;
    db.prepare('INSERT OR IGNORE INTO resumes VALUES (?, ?, ?)').run(id, body, new Date().toISOString());
    saveSetting(db, activeResumeSetting, id);
    db.prepare(`
      DELETE FROM resumes WHERE id = ? AND id <> ? AND NOT EXISTS (
        SELECT 1 FROM actions WHERE json_extract(body, '$.resumeId') = resumes.id
      )
    `).run(previousId, id);
    return { id, ...resume };
  });
}

export function saveGrant(db, input) {
  const platform = platformId(input.platform);
  const account = requiredString(input.account, '平台账号标识');
  const kind = choice(input.kind ?? 'apply', ['apply', 'reply'], '授权类型');
  if (typeof input.enabled !== 'boolean') throw new Error('enabled 应为 true 或 false');

  return transaction(db, () => {
    const key = kind === 'reply' ? 'replyGrants' : 'applyGrants';
    const grants = setting(db, key, []);
    const index = grants.findIndex(grant => grant.platform === platform && grant.account === account);
    if (!input.enabled) {
      if (index >= 0) grants.splice(index, 1);
      saveSetting(db, key, grants);
      return { platform, account, enabled: false };
    }

    const grant = { platform, account };
    if (kind === 'apply') {
      const scope = effectivePrefs(db, input.scope);
      if (!scope.locations.length || !scope.roles.length || !scope.platforms.includes(platform)) {
        throw new Error('先保存自动投递覆盖的地点、方向和平台');
      }
      const maxPerDay = nonnegativeInteger(input.maxPerDay ?? null, 'maxPerDay');
      if (maxPerDay === 0) throw new Error('每天的投递上限应大于零');
      Object.assign(grant, { maxPerDay, scope });
    }
    if (index >= 0) grants[index] = grant;
    else grants.push(grant);
    saveSetting(db, key, grants);
    return grant;
  });
}

const companyProfileFields = [
  'id', 'url', 'legalName', 'officeAddress', 'registeredAddress', 'website',
  'foundedOn', 'registeredOn', 'registeredCapital', 'fundingStage', 'businessScope', 'description',
];

function normalizeCompanyProfile(profile) {
  if (profile === null || profile === undefined) return profile;
  if (typeof profile !== 'object' || Array.isArray(profile)) throw new Error('公司资料应为对象');

  const fields = {};
  for (const field of companyProfileFields) {
    if (Object.hasOwn(profile, field)) {
      const value = profile[field];
      if (value === null) fields[field] = null;
      else if (field === 'url' || field === 'website') fields[field] = requiredWebUrl(value, field);
      else fields[field] = requiredString(value, field);
    }
  }
  if (Object.hasOwn(profile, 'sourceUrls')) {
    fields.sourceUrls = stringList(profile.sourceUrls, '公司资料来源网址')
      .map(value => requiredWebUrl(value, '公司资料来源网址'));
  }
  return fields;
}

function jobEducation(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('岗位学历应填写要求对象或 null');
  return {
    minimum: value.minimum == null ? null : choice(value.minimum, educationChoices, '岗位最低学历'),
    label: value.label == null ? null : requiredString(value.label, '岗位学历原文'),
  };
}

export function workplaceAddressKey(address) {
  return typeof address === 'string' ? address.trim().replace(/\s+/g, ' ') || null : null;
}

function mergeWorkplaceCoordinates(job, previous, observed) {
  const addresses = (Array.isArray(job.address) ? job.address : [job.address]).filter(workplaceAddressKey);
  const labels = new Map(addresses.map(address => [workplaceAddressKey(address), address]));
  const points = new Map();
  if (previous.location === job.location) {
    for (const point of previous.workplaceCoordinates ?? []) {
      const key = workplaceAddressKey(point.address);
      if (labels.has(key) || (key === null && !labels.size)) points.set(key, point);
    }
  }

  if (observed != null && !Array.isArray(observed)) throw new Error('岗位坐标应为列表');
  for (const point of observed ?? []) {
    const { lat, lng, crs } = point ?? {};
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) {
      throw new Error('填写平台提供的有效工作地点经纬度');
    }
    choice(crs, ['wgs84', 'gcj02', 'bd09'], '岗位坐标系');
    const address = point.address == null ? addresses[0] ?? null : requiredString(point.address, '坐标对应的工作地址');
    const key = workplaceAddressKey(address);
    if ((point.address == null && labels.size > 1) || (key !== null && !labels.has(key))) {
      throw new Error('岗位坐标必须对应已核实的工作地址');
    }
    const sourceUrl = requiredWebUrl(point.sourceUrl ?? job.url, '岗位坐标来源链接');
    points.set(key, { address: labels.get(key) ?? null, lat, lng, crs, sourceUrl });
  }
  return [...points.values()];
}

export function saveJobs(db, inputs) {
  if (!Array.isArray(inputs)) throw new Error('岗位输入应为列表');
  const lookup = db.prepare('SELECT body FROM jobs WHERE platform = ? AND job_id = ?');
  const write = db.prepare(`
    INSERT INTO jobs VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(platform, job_id) DO UPDATE SET body = excluded.body, last_seen = excluded.last_seen
  `);

  return transaction(db, () => {
    let added = 0;
    const changed = [];
    const now = new Date().toISOString();
    for (const input of inputs) {
      const platform = platformId(input.platform);
      const id = requiredString(input.id, '平台岗位 ID');
      const existing = lookup.get(platform, id);
      const stored = existing ? JSON.parse(existing.body) : {};
      const profile = normalizeCompanyProfile(input.companyProfile);
      const storedId = stored.companyProfile?.id;
      const nextCompany = input.company === undefined ? stored.company : requiredString(input.company, '公司名称');
      const sameEmployer = storedId && profile?.id ? storedId === profile.id : stored.company === nextCompany;
      const previous = sameEmployer ? stored : {};
      const job = { ...previous, ...input, platform, id };
      job.title = requiredString(job.title, '岗位名称');
      job.company = requiredString(job.company, '公司名称');
      if (input.url != null) job.url = requiredWebUrl(input.url, '岗位原文链接');
      job.monthlyMinCny = nonnegativeInteger(job.monthlyMinCny ?? null, 'monthlyMinCny');
      job.doubleWeekend = choice(job.doubleWeekend ?? 'unknown', ['yes', 'no', 'unknown'], '岗位双休状态');
      if (Object.hasOwn(input, 'education')) job.education = jobEducation(input.education);
      if (Object.hasOwn(input, 'companySize')) job.companySize = employeeRange(input.companySize);
      if (Object.hasOwn(input, 'address')) {
        const addresses = typeof input.address === 'string' ? [input.address] : input.address ?? [];
        job.address = stringList(addresses, '岗位工作地址');
      }
      if (Object.hasOwn(job, 'workplaceCoordinates')) {
        const points = mergeWorkplaceCoordinates(job, previous, input.workplaceCoordinates);
        if (points.length) job.workplaceCoordinates = points;
        else delete job.workplaceCoordinates;
      }
      if (profile) {
        job.companyProfile = { ...previous.companyProfile, ...profile };
        if (profile.sourceUrls) {
          const savedSources = previous.companyProfile?.sourceUrls ?? [];
          job.companyProfile.sourceUrls = [...new Set([...savedSources, ...profile.sourceUrls])];
        }
      }
      const body = JSON.stringify(job);
      write.run(platform, id, body, now, now);
      if (!existing) {
        added += 1;
        changed.push({ platform, id, change: 'new' });
      } else if (body !== existing.body) {
        changed.push({ platform, id, change: 'updated' });
      }
    }
    return { seen: inputs.length, added, changed };
  });
}

function companySizeFit(observed, preference) {
  if (!preference || preference.mode === 'any') return null;
  const min = observed?.minEmployees ?? null;
  const max = observed?.maxEmployees ?? null;
  if (min === null && max === null) return 'unknown';

  const lower = min ?? 0;
  const upper = max ?? Infinity;
  const wantedLower = preference.minEmployees ?? 0;
  const wantedUpper = preference.maxEmployees ?? Infinity;
  if (lower > wantedUpper || upper < wantedLower) return 'outside';
  if (lower >= wantedLower && upper <= wantedUpper) return 'match';
  return 'partial';
}

function educationFit(requirement, maximum) {
  if (maximum == null || maximum === 'any') return null;
  if (requirement?.minimum === 'any') return 'match';
  const minimum = educationOrder.indexOf(requirement?.minimum);
  if (minimum < 0) return 'unknown';
  return minimum <= educationOrder.indexOf(maximum) ? 'match' : 'outside';
}

function screen(job, prefs, matchedRole) {
  const excluded = [];
  const review = [];
  if (prefs.locations.length && !prefs.locations.includes('不限')) {
    if (!job.location) review.push('工作地点待核实');
    else if (!prefs.locations.includes(job.location)) excluded.push('工作地点不符');
  }
  if (prefs.monthlyMinCny > 0) {
    if (job.monthlyMinCny === null) review.push('薪资下限待核实');
    else if (job.monthlyMinCny < prefs.monthlyMinCny) excluded.push('薪资下限不足');
  }
  const degreeFit = educationFit(job.education, prefs.educationMax);
  if (degreeFit === 'outside') excluded.push('岗位学历高于上限');
  if (degreeFit === 'unknown') review.push('岗位学历待核实');
  const sizeFit = companySizeFit(job.companySize, prefs.companySize);
  if (prefs.companySize?.mode === 'require' && sizeFit !== 'match') {
    if (sizeFit === 'outside') excluded.push('公司人数范围不符');
    else review.push('公司人数范围待核实');
  }
  if (prefs.doubleWeekend === 'require') {
    if (job.doubleWeekend === 'unknown') review.push('双休待核实');
    else if (job.doubleWeekend === 'no') excluded.push('作息不符');
  }
  if (matchedRole !== undefined && !prefs.roles.includes('不限') && !prefs.roles.includes(matchedRole)) {
    excluded.push('超出已选方向');
  }
  return {
    status: excluded.length ? 'excluded' : review.length ? 'review' : 'eligible',
    reasons: [...excluded, ...review],
    educationFit: degreeFit,
    companySizeFit: sizeFit,
    priorityNote: prefs.doubleWeekend === 'prefer' && job.doubleWeekend === 'unknown' ? '双休待问' : null,
  };
}

export function listJobs(db, platform, override, jobIds) {
  if (!db) return [];
  const prefs = effectivePrefs(db, override);
  const ids = JSON.stringify(jobIds);
  const rows = db.prepare(`
    SELECT body, first_seen, last_seen FROM jobs
    WHERE (? IS NULL OR platform = ?) AND (? = '[]' OR job_id IN (SELECT value FROM json_each(?)))
    ORDER BY last_seen DESC, first_seen DESC
  `).all(platform ?? null, platform ?? null, ids, ids);
  const jobs = rows.map(row => {
    const job = JSON.parse(row.body);
    return { ...job, firstSeen: row.first_seen, lastSeen: row.last_seen, screen: screen(job, prefs) };
  });
  if (prefs.companySize?.mode === 'prefer') {
    const sizePriority = job => Number(job.screen.status === 'eligible' && job.screen.companySizeFit === 'match');
    jobs.sort((left, right) => sizePriority(right) - sizePriority(left));
  }
  return jobs;
}

const chinaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });

function now() {
  const time = new Date();
  return { iso: time.toISOString(), localDay: chinaDate.format(time) };
}

function previousAction(db, action) {
  return db.prepare(`
    SELECT id, body, status, evidence FROM actions
    WHERE platform = ? AND account = ? AND kind = ? AND target = ? AND operation = ? AND status <> 'failed'
  `).get(action.platform, action.account, action.kind, action.target, action.operation);
}

function insertAction(db, action, status, evidence = null, time = now()) {
  const { iso, localDay } = time;
  const row = db.prepare(`
    INSERT INTO actions (platform, account, kind, target, operation, body, status, evidence, local_day, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(action.platform, action.account, action.kind, action.target, action.operation, JSON.stringify(action), status,
    evidence, localDay, iso, iso);
  return Number(row.lastInsertRowid);
}

export function reserveAction(db, input) {
  const kind = choice(input.kind, ['apply', 'message'], 'kind');
  const action = {
    kind,
    platform: platformId(input.platform),
    account: requiredString(input.account, '已核对的平台账号标识'),
    target: requiredString(kind === 'apply' ? input.jobId : input.threadId, '岗位或会话 ID'),
    operation: kind === 'apply' ? '' : requiredString(input.operation, '本次发送的稳定操作标识'),
    authorization: choice(input.authorization, ['selected', 'standing'], 'authorization'),
  };

  return transaction(db, () => {
    const time = now();
    const previous = previousAction(db, action);
    if (previous) return { id: previous.id, status: previous.status, evidence: previous.evidence, proceed: false };
    if (kind === 'message') {
      if (action.authorization === 'standing') {
        const grant = setting(db, 'replyGrants', []).find(item => item.platform === action.platform && item.account === action.account);
        if (!grant) throw new Error('这个平台账号缺少自动回复授权');
        const messages = listMessages(db, action.platform, action.account, action.target);
        const incoming = messages.find(message => action.operation === `reply:${message.id}`);
        const hasLater = incoming?.sentAt && messages.some(message => message.sentAt > incoming.sentAt);
        if (incoming?.direction !== 'incoming' || hasLater) {
          throw new Error('自动回复须对应已同步且尚未回复的最新 HR 来信');
        }
        const unresolved = db.prepare(`
          SELECT id, status, evidence FROM actions
          WHERE platform = ? AND account = ? AND kind = 'message' AND target = ? AND status = 'pending'
          ORDER BY id DESC LIMIT 1
        `).get(action.platform, action.account, action.target);
        if (unresolved) return { ...unresolved, proceed: false };
      }
      action.text = requiredString(input.text, '待发送消息');
      if (input.jobId) action.jobId = requiredString(input.jobId, '相关平台岗位 ID');
      if (input.threadUrl != null) action.threadUrl = requiredWebUrl(input.threadUrl, '原会话链接');
    } else {
      const row = db.prepare('SELECT body FROM jobs WHERE platform = ? AND job_id = ?').get(action.platform, action.target);
      if (!row) throw new Error('先保存平台上确认的岗位详情');
      action.job = JSON.parse(row.body);
      const preferences = effectivePrefs(db, input.override);
      if (educationFit(action.job.education, preferences.educationMax) === 'outside') {
        throw new Error('岗位最低学历超出当前学历上限');
      }
      action.resumeId = requiredString(input.resumeId, '实际使用的简历版本 ID');
      const resumeRow = db.prepare('SELECT body FROM resumes WHERE id = ?').get(action.resumeId);
      if (!resumeRow) throw new Error('先归档实际使用的简历版本');
      const resume = JSON.parse(resumeRow.body);
      const hasFile = resume.file && existsSync(resume.file)
        && (!resume.sha256 || createHash('sha256').update(readFileSync(resume.file)).digest('hex') === resume.sha256);
      let onlineVersion = input.onlineResumeVersion;
      if (onlineVersion == null && resume.online?.platform === action.platform && resume.online.account === action.account) {
        onlineVersion = resume.online.version;
      }
      if (onlineVersion != null) onlineVersion = requiredString(onlineVersion, '已核对的当前平台简历版本');
      const methods = [...(hasFile ? ['file'] : []), ...(onlineVersion ? ['online'] : [])];
      if (!methods.length) throw new Error('提供可用的本地简历文件或已核对的当前平台简历版本');
      action.resumeMethod = choice(input.resumeMethod ?? (methods.length === 1 ? methods[0] : null), methods, 'resumeMethod');
      if (action.resumeMethod === 'online') action.onlineResumeVersion = onlineVersion;
      if (action.authorization === 'standing') {
        const grant = setting(db, 'applyGrants', []).find(item => item.platform === action.platform && item.account === action.account);
        if (!grant) throw new Error('这个平台账号缺少持续投递授权');
        const matchedRole = requiredString(input.matchedRole, '符合的授权方向');
        const currentRole = requiredString(input.currentRole ?? matchedRole, '本轮匹配的求职方向');
        action.matchEvidence = requiredString(input.matchEvidence, '岗位要求对应的简历经历');
        if (!preferences.platforms.includes(action.platform)
          || screen(action.job, preferences, currentRole).status !== 'eligible'
          || screen(action.job, grant.scope, matchedRole).status !== 'eligible') {
          throw new Error('岗位须符合当前条件和已授权范围');
        }
        const used = db.prepare(`
          SELECT count(*) AS count FROM actions WHERE platform = ? AND account = ?
          AND kind = 'apply' AND local_day = ? AND status <> 'failed'
          AND json_extract(body, '$.authorization') = 'standing'
        `).get(action.platform, action.account, time.localDay).count;
        if (grant.maxPerDay !== null && used >= grant.maxPerDay) throw new Error('已达到该账号的每日投递上限');
        action.scope = grant.scope;
      }
    }
    return { id: insertAction(db, action, 'pending', null, time), status: 'pending', proceed: true };
  });
}

function calendarDate(value, field) {
  const text = requiredString(value, field);
  const date = new Date(text + 'T00:00:00.000Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new Error(`${field}应为有效的 YYYY-MM-DD`);
  }
  return text;
}

function timestamp(value, field) {
  const text = requiredString(value, field);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(text)) {
    throw new Error(`${field}应为带时区的 ISO 时间`);
  }
  calendarDate(text.slice(0, 10), field);
  const time = new Date(text);
  if (!Number.isFinite(time.getTime())) throw new Error(`${field}应为有效时间`);
  return time.toISOString();
}

function linkedMetadata(input) {
  const metadata = {};
  for (const field of ['company', 'title', 'recruiter']) {
    if (input[field] != null) metadata[field] = requiredString(input[field], field);
  }
  for (const field of ['jobUrl', 'companyUrl', 'threadUrl', 'sourceUrl']) {
    if (input[field] != null) metadata[field] = requiredWebUrl(input[field], field);
  }
  return metadata;
}

function historyMetadata(input, kind) {
  const metadata = {};
  if (input.eventDate != null) metadata.eventDate = calendarDate(input.eventDate, '发生日期');
  if (input.eventAt != null) {
    metadata.eventAt = timestamp(input.eventAt, '发生时间');
    const day = chinaDate.format(new Date(metadata.eventAt));
    if (metadata.eventDate && metadata.eventDate !== day) throw new Error('发生日期须与发生时间的北京时间一致');
    metadata.eventDate = day;
  }
  if (kind === 'apply' && input.threadId != null) {
    metadata.threadId = requiredString(input.threadId, '对应的平台会话 ID');
  }
  if (input.replyCheck != null) {
    const check = input.replyCheck;
    const status = choice(check.status, ['waiting', 'replied'], '会话核对结果');
    const checkedAt = timestamp(check.checkedAt, '核对时间');
    metadata.replyCheck = { status, checkedAt, evidence: requiredString(check.evidence, '会话核对凭据') };
    if (status === 'replied' && check.replyAt != null) {
      const replyAt = timestamp(check.replyAt, '回复时间');
      if (replyAt > checkedAt) throw new Error('回复时间不能晚于核对时间');
      metadata.replyCheck.replyAt = replyAt;
    }
  }
  if (input.dateLabel != null) metadata.dateLabel = requiredString(input.dateLabel, 'dateLabel');
  return { ...metadata, ...linkedMetadata(input) };
}

export function finishAction(db, input) {
  if (!Number.isSafeInteger(input.id) || input.id <= 0) throw new Error('使用 reserve 返回的动作 ID');
  const status = choice(input.status, ['pending', 'verified', 'failed'], 'status');
  const evidence = requiredString(input.evidence, '平台核对结果或未核实原因');
  return transaction(db, () => {
    const current = db.prepare('SELECT body, status FROM actions WHERE id = ?').get(input.id);
    if (!current) throw new Error('动作记录不存在');
    if (current.status !== 'pending') return { id: input.id, status: current.status };
    const action = JSON.parse(current.body);
    const verified = status === 'verified' ? { ...action, ...historyMetadata(input, action.kind) } : null;
    const checkedAt = new Date().toISOString();
    db.prepare('UPDATE actions SET body = ?, status = ?, evidence = ?, updated_at = ? WHERE id = ?')
      .run(verified ? JSON.stringify(verified) : current.body, status, evidence, checkedAt, input.id);
    if (verified?.kind === 'apply') {
      const { platform, account, target, threadId } = verified;
      const replied = listProgress(db, platform, account, [target], { replyStatus: 'replied' }).length > 0;
      if (!replied) {
        upsertJobProgress(db, {
          platform, account, jobId: target, threadId: threadId ?? null,
          metadata: linkedMetadata(verified), stage: { value: 'waiting', checkedAt, evidence },
        }, true);
      }
    }
    return { id: input.id, status, evidence };
  });
}

export function syncHistory(db, inputs) {
  if (!Array.isArray(inputs)) throw new Error('求职历史应为列表');
  return transaction(db, () => {
    let added = 0;
    let updated = 0;
    for (const input of inputs) {
      const kind = choice(input.kind ?? 'apply', historyKinds, '历史动作类型');
      const action = {
        platform: platformId(input.platform),
        account: requiredString(input.account, '平台账号标识'),
        kind,
        target: kind === 'apply'
          ? requiredString(input.jobId, '平台岗位 ID')
          : requiredString(input.threadId, '平台会话 ID'),
        operation: '',
        authorization: 'history',
      };
      const metadata = historyMetadata(input, kind);
      if (kind === 'contact') {
        if (input.initiatedByUser !== true) throw new Error('主动开聊记录需要发起方为求职者的证据');
        metadata.initiatedByUser = true;
      }
      if (kind !== 'apply') {
        if (input.jobId != null) metadata.jobId = requiredString(input.jobId, '对应的平台岗位 ID');
      }
      const evidence = requiredString(input.evidence, '平台求职历史凭据');
      const current = previousAction(db, action);
      if (!current) {
        insertAction(db, { ...action, ...metadata }, 'verified', evidence);
        added += 1;
        continue;
      }

      const stored = JSON.parse(current.body);
      if (kind === 'resume_sent' && ((stored.eventDate && metadata.eventDate && metadata.eventDate < stored.eventDate)
        || (stored.eventAt && metadata.eventAt && metadata.eventAt < stored.eventAt))) continue;
      const merged = { ...stored, ...metadata };
      const hasNewDate = metadata.eventDate && metadata.eventDate !== stored.eventDate;
      const dateChanged = stored.eventDate && hasNewDate;
      const timeChanged = stored.eventAt && metadata.eventAt && metadata.eventAt !== stored.eventAt;
      const threadChanged = stored.threadId && metadata.threadId && metadata.threadId !== stored.threadId;
      const jobChanged = stored.jobId && metadata.jobId && metadata.jobId !== stored.jobId;
      const eventChanged = dateChanged || timeChanged || threadChanged || jobChanged;
      if (hasNewDate && !metadata.dateLabel) delete merged.dateLabel;
      if (dateChanged && !metadata.eventAt) delete merged.eventAt;
      if (eventChanged && !metadata.replyCheck) delete merged.replyCheck;
      if (!eventChanged && stored.replyCheck && metadata.replyCheck) {
        const previous = stored.replyCheck;
        const observed = metadata.replyCheck;
        const usePrevious = previous.status === observed.status
          ? previous.checkedAt > observed.checkedAt
          : previous.status === 'replied';
        if (usePrevious) merged.replyCheck = previous;
        if (previous.status === 'replied' && observed.status === 'replied') {
          const latestReplyAt = observed.replyAt && observed.replyAt > (previous.replyAt ?? '')
            ? observed.replyAt : previous.replyAt;
          if (latestReplyAt) merged.replyCheck = { ...merged.replyCheck, replyAt: latestReplyAt };
        }
      }
      // An observation with no date must not replace a dated event's original evidence.
      const preservesDate = stored.eventDate && !metadata.eventDate;
      if (preservesDate) {
        if (stored.dateLabel === undefined) delete merged.dateLabel;
        else merged.dateLabel = stored.dateLabel;
        if (webUrl(stored.sourceUrl)) merged.sourceUrl = stored.sourceUrl;
      }
      const body = JSON.stringify(merged);
      const proof = preservesDate ? current.evidence : evidence;
      if (current.status !== 'verified' || body !== current.body || proof !== current.evidence) {
        db.prepare("UPDATE actions SET body = ?, status = 'verified', evidence = ?, updated_at = ? WHERE id = ?")
          .run(body, proof, new Date().toISOString(), current.id);
        updated += 1;
      }
    }
    return { seen: inputs.length, added, updated };
  });
}

export function listActions(db, platform, account, jobIds) {
  const ids = JSON.stringify(jobIds);
  return db?.prepare(`
    SELECT id, body, status, evidence, created_at, updated_at FROM actions
    WHERE (? IS NULL OR platform = ?) AND (? IS NULL OR account = ?)
    AND (? = '[]' OR (kind = 'apply' AND target IN (SELECT value FROM json_each(?)))
    OR json_extract(body, '$.jobId') IN (SELECT value FROM json_each(?)))
    ORDER BY id DESC
  `).all(platform ?? null, platform ?? null, account ?? null, account ?? null, ids, ids, ids)
    .map(row => ({ ...row, body: JSON.parse(row.body) })) ?? [];
}

function threadLinks(db) {
  return db.prepare(`
    SELECT json_extract(body, '$.threadUrl') AS url FROM messages
    WHERE platform = ? AND account = ? AND thread = ? AND json_type(body, '$.threadUrl') = 'text'
    ORDER BY rowid DESC LIMIT 1
  `);
}

export function listHistory(db, platform, account, jobIds, kind) {
  if (!db) return [];
  const lookup = db.prepare('SELECT body FROM jobs WHERE platform = ? AND job_id = ?');
  const threadLookup = threadLinks(db);
  const events = [];
  for (const row of listActions(db, platform, account, jobIds)) {
    const action = row.body;
    if (row.status !== 'verified' || !historyKinds.includes(action.kind)) continue;
    if (kind && action.kind !== kind) continue;
    const jobId = action.kind === 'apply' ? action.target : action.jobId ?? null;
    const threadId = action.kind === 'apply' ? action.threadId ?? null : action.target;
    const savedJob = jobId ? lookup.get(action.platform, jobId) : null;
    const snapshot = action.job ?? {};
    const currentJob = savedJob ? JSON.parse(savedJob.body) : {};
    const company = action.company ?? snapshot.company;
    const linkedJob = company && currentJob.company && company !== currentJob.company ? {} : currentJob;
    const savedThreadUrl = threadId
      ? threadLookup.get(action.platform, action.account, threadId)?.url
      : null;
    events.push({
      id: row.id,
      kind: action.kind,
      platform: action.platform,
      account: action.account,
      jobId,
      threadId,
      company: company ?? linkedJob.company ?? null,
      title: action.title ?? snapshot.title ?? linkedJob.title ?? null,
      recruiter: action.recruiter ?? null,
      eventDate: action.eventDate ?? null,
      eventAt: action.eventAt ?? null,
      dateLabel: action.dateLabel ?? null,
      replyCheck: action.replyCheck ?? null,
      recordedAt: row.created_at,
      jobUrl: webUrl(action.jobUrl) ?? webUrl(snapshot.url) ?? webUrl(linkedJob.url),
      companyUrl: webUrl(action.companyUrl) ?? webUrl(snapshot.companyProfile?.url) ?? webUrl(linkedJob.companyProfile?.url),
      threadUrl: webUrl(action.threadUrl) ?? webUrl(savedThreadUrl),
      sourceUrl: webUrl(action.sourceUrl),
      evidence: row.evidence,
    });
  }
  return events.sort((left, right) => (right.eventDate ?? '').localeCompare(left.eventDate ?? '')
    || (right.eventAt ?? '').localeCompare(left.eventAt ?? ''));
}

export function listProgress(db, platform, account, jobIds, { kind, replyStatus, company }) {
  if (!db) return [];
  const messageTimes = `
    SELECT max(CASE WHEN json_extract(body, '$.direction') = 'incoming' THEN sent_at END) AS reply_at,
           max(CASE WHEN json_extract(body, '$.direction') = 'outgoing' THEN sent_at END) AS outbound_at
    FROM messages
    WHERE platform = ? AND account = ? AND sent_at <> '' AND
  `;
  const byThread = db.prepare(messageTimes + ' thread = ?');
  const byJob = db.prepare(messageTimes + " json_extract(body, '$.jobId') = ?");
  const threadSend = db.prepare(`
    SELECT max(json_extract(body, '$.eventAt')) AS sent_at
    FROM actions WHERE platform = ? AND account = ? AND target = ? AND status = 'verified'
    AND kind IN ('contact', 'resume_sent', 'message')
  `);
  const events = [];
  for (const event of listHistory(db, platform, account, jobIds, kind)) {
    if (company && !event.company?.toLowerCase().includes(company.toLowerCase())) continue;
    const { reply_at: receivedAt, outbound_at: outboundAt } = event.threadId
      ? byThread.get(event.platform, event.account, event.threadId)
      : byJob.get(event.platform, event.account, event.jobId);
    const replyFollowsEvent = receivedAt && (event.eventAt
      ? receivedAt > event.eventAt
      : event.eventDate && chinaDate.format(new Date(receivedAt)) > event.eventDate);
    const check = event.replyCheck;
    const checkAnchor = check?.replyAt ?? check?.checkedAt;
    const checkFollowsEvent = checkAnchor && (event.eventAt
      ? checkAnchor >= event.eventAt
      : !event.eventDate || chinaDate.format(new Date(checkAnchor)) >= event.eventDate);
    const observed = checkFollowsEvent ? check : null;
    const status = replyFollowsEvent ? 'replied' : observed?.status ?? 'unchecked';
    if (replyStatus && replyStatus !== status) continue;

    const observedReplyAt = observed?.replyAt ?? null;
    const replyAt = replyFollowsEvent && receivedAt > (observedReplyAt ?? '') ? receivedAt : observedReplyAt;
    const actionSentAt = event.threadId ? threadSend.get(event.platform, event.account, event.threadId).sent_at : null;
    const lastOutboundAt = actionSentAt && actionSentAt > (outboundAt ?? '') ? actionSentAt : outboundAt;
    events.push({
      ...event, replyStatus: status, replyAt, replyCheckedAt: observed?.checkedAt ?? null, lastOutboundAt,
    });
  }
  return events;
}

function latestObservation(previous, current) {
  return current && (!previous || current.checkedAt >= previous.checkedAt) ? current : previous ?? null;
}

function upsertJobProgress(db, input, initialize = false) {
  const { platform, account, threadId, metadata, stage, read } = input;
  const linkedJobs = threadId ? db.prepare(`
    SELECT DISTINCT job_id FROM job_progress
    WHERE platform = ? AND account = ? AND thread_id = ? AND job_id IS NOT NULL LIMIT 2
  `).all(platform, account, threadId) : [];
  const jobId = input.jobId ?? (linkedJobs.length === 1 ? linkedJobs[0].job_id : null);
  const target = jobId ? `job:${jobId}` : `thread:${threadId}`;
  const lookup = db.prepare('SELECT body, thread_id FROM job_progress WHERE platform = ? AND account = ? AND target = ?');
  const row = lookup.get(platform, account, target);
  const previous = row ? JSON.parse(row.body) : {};
  const unlinkedTarget = `thread:${threadId}`;
  const canLink = jobId && threadId && linkedJobs.every(link => link.job_id === jobId);
  const unlinkedRow = canLink ? lookup.get(platform, account, unlinkedTarget) : null;
  const unlinked = unlinkedRow ? JSON.parse(unlinkedRow.body) : {};
  const previousStage = latestObservation(unlinked.stage, previous.stage);
  const previousRead = latestObservation(unlinked.read, previous.read);
  const lastCheck = latestObservation(previous.stage, previous.read)?.checkedAt;
  const inputCheck = latestObservation(stage, read)?.checkedAt;
  const stale = lastCheck && inputCheck < lastCheck;
  const linkedThread = (stale ? row?.thread_id : threadId) ?? row?.thread_id ?? threadId ?? null;
  const sameThread = !row?.thread_id || row.thread_id === linkedThread;
  const inputMatchesThread = !threadId || threadId === linkedThread;
  const readForThread = latestObservation(inputMatchesThread ? unlinked.read : null, sameThread ? previous.read : null);
  const currentLink = inputMatchesThread ? metadata.threadUrl ?? unlinked.metadata?.threadUrl : null;
  const previousLink = sameThread ? previous.metadata?.threadUrl : null;
  const next = {
    metadata: stale ? { ...metadata, ...unlinked.metadata, ...previous.metadata }
      : { ...unlinked.metadata, ...previous.metadata, ...metadata },
    stage: initialize && previousStage ? previousStage : latestObservation(previousStage, stage),
    read: latestObservation(readForThread, inputMatchesThread ? read : null),
  };
  const link = stale ? previousLink ?? currentLink : currentLink ?? previousLink;
  if (link) next.metadata.threadUrl = link;
  else delete next.metadata.threadUrl;
  db.prepare(`
    INSERT INTO job_progress VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(platform, account, target) DO UPDATE
    SET job_id = excluded.job_id, thread_id = excluded.thread_id, body = excluded.body
  `).run(platform, account, target, jobId, linkedThread, JSON.stringify(next));
  if (unlinkedRow) {
    db.prepare('DELETE FROM job_progress WHERE platform = ? AND account = ? AND target = ?')
      .run(platform, account, unlinkedTarget);
  }
  return {
    platform, account, jobId, threadId: linkedThread,
    previousStage: previousStage?.value ?? null, stage: next.stage?.value ?? null,
    previousReadWithoutReply: previousRead?.value ?? null, readWithoutReply: next.read?.value ?? null,
  };
}

export function saveJobProgress(db, inputs) {
  if (!Array.isArray(inputs)) throw new Error('求职进展应为列表');
  return transaction(db, () => {
    const changes = [];
    for (const input of inputs) {
      const platform = platformId(input.platform);
      const account = requiredString(input.account, '平台账号标识');
      const jobId = input.jobId == null ? null : requiredString(input.jobId, '岗位 ID');
      const threadId = input.threadId == null ? null : requiredString(input.threadId, '会话 ID');
      if (!jobId && !threadId) throw new Error('求职进展须对应岗位或会话');
      const checkedAt = timestamp(input.checkedAt, '核对时间');
      const evidence = requiredString(input.evidence, '岗位或会话核对凭据');
      const stage = input.stage === undefined ? null : {
        value: choice(input.stage, progressStages, '进展状态'), checkedAt, evidence,
      };
      const isRead = input.readWithoutReply;
      if (isRead != null && typeof isRead !== 'boolean') throw new Error('已读未回应为布尔值或 null');
      const read = isRead === undefined ? null : { value: isRead, checkedAt, evidence };
      if (!stage && !read) throw new Error('填写已经核实的进展或已读未回标记');
      const result = upsertJobProgress(db, { platform, account, jobId, threadId, metadata: linkedMetadata(input), stage, read });
      if (result.previousStage !== result.stage || result.previousReadWithoutReply !== result.readWithoutReply) {
        changes.push(result);
      }
    }
    return { seen: inputs.length, changes };
  });
}

export function listPipeline(db, platform, account, jobIds, { stage, company, thread }) {
  if (!db) return [];
  const hasProgress = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'job_progress'").get();
  const saved = hasProgress ? db.prepare(`
    SELECT platform, account, job_id AS jobId, thread_id AS threadId, body FROM job_progress
    WHERE (? IS NULL OR platform = ?) AND (? IS NULL OR account = ?)
  `).all(platform ?? null, platform ?? null, account ?? null, account ?? null) : [];
  const events = listProgress(db, platform, account, [], {});
  const threadKey = entry => JSON.stringify([entry.platform, entry.account, entry.threadId]);
  const jobsByThread = new Map();
  for (const entry of [...events, ...saved]) {
    if (!entry.jobId || !entry.threadId) continue;
    const key = threadKey(entry);
    const known = jobsByThread.get(key);
    jobsByThread.set(key, known === undefined || known === entry.jobId ? entry.jobId : null);
  }

  const entries = new Map();
  function entryFor(source) {
    const jobId = source.jobId ?? jobsByThread.get(threadKey(source)) ?? null;
    const target = jobId ? `job:${jobId}` : `thread:${source.threadId}`;
    const key = JSON.stringify([source.platform, source.account, target]);
    if (!entries.has(key)) {
      entries.set(key, {
        platform: source.platform, account: source.account, jobId, threadId: source.threadId,
        applied: false, resumeSent: false, contacted: false, metadata: {},
      });
    }
    const entry = entries.get(key);
    entry.threadId ??= source.threadId;
    return entry;
  }

  for (const event of events) {
    const entry = entryFor(event);
    entry.metadata = { ...linkedMetadata(event), ...entry.metadata };
    entry.applied ||= event.kind === 'apply';
    entry.resumeSent ||= event.kind === 'resume_sent';
    entry.contacted ||= event.kind === 'contact';
    if (event.replyStatus === 'replied' && entry.fallbackStage !== 'talking') {
      entry.fallbackStage = 'talking';
      entry.fallbackCheckedAt = event.replyCheckedAt;
    } else if (event.replyStatus === 'waiting' && !entry.fallbackStage) {
      entry.fallbackStage = 'waiting';
      entry.fallbackCheckedAt = event.replyCheckedAt;
    }
    if (event.lastOutboundAt && event.lastOutboundAt > (entry.lastOutboundAt ?? '')) entry.lastOutboundAt = event.lastOutboundAt;
  }
  for (const row of saved) {
    const entry = entryFor(row);
    const progress = JSON.parse(row.body);
    const { threadUrl, ...metadata } = progress.metadata;
    const observation = latestObservation(progress.stage, progress.read);
    const prior = latestObservation(entry.stageObservation, entry.readObservation);
    if (row.threadId && row.threadId !== entry.threadId && latestObservation(prior, observation) === observation) {
      entry.threadId = row.threadId;
      entry.readObservation = null;
      delete entry.metadata.threadUrl;
    }
    entry.metadata = { ...entry.metadata, ...metadata };
    entry.stageObservation = latestObservation(entry.stageObservation, progress.stage);
    if (!row.threadId || row.threadId === entry.threadId) {
      if (threadUrl) entry.metadata.threadUrl = threadUrl;
      entry.readObservation = latestObservation(entry.readObservation, progress.read);
    }
  }

  const threadLookup = threadLinks(db);
  const results = [];
  for (const entry of entries.values()) {
    const { metadata, stageObservation, readObservation, fallbackStage, fallbackCheckedAt, ...identity } = entry;
    const status = stageObservation?.value ?? fallbackStage ?? null;
    if (jobIds.length && !jobIds.includes(entry.jobId)) continue;
    if (thread && entry.threadId !== thread) continue;
    if (stage && status !== stage) continue;
    if (company && !metadata.company?.toLowerCase().includes(company.toLowerCase())) continue;
    const threadUrl = metadata.threadUrl ?? (entry.threadId
      ? webUrl(threadLookup.get(entry.platform, entry.account, entry.threadId)?.url) : null);
    results.push({
      ...identity, ...metadata, threadUrl,
      stage: status, stageCheckedAt: stageObservation?.checkedAt ?? fallbackCheckedAt ?? null,
      stageEvidence: stageObservation?.evidence ?? null,
      readWithoutReply: readObservation?.value ?? null, readCheckedAt: readObservation?.checkedAt ?? null,
      readEvidence: readObservation?.evidence ?? null,
    });
  }
  return results;
}

export function saveMessages(db, inputs) {
  if (!Array.isArray(inputs)) throw new Error('会话消息应为列表');
  const lookup = db.prepare('SELECT body FROM messages WHERE platform = ? AND account = ? AND thread = ? AND message_id = ?');
  const write = db.prepare(`
    INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(platform, account, thread, message_id)
    DO UPDATE SET body = excluded.body, sent_at = excluded.sent_at
  `);
  return transaction(db, () => {
    let added = 0;
    let incomingAdded = 0;
    for (const input of inputs) {
      const message = {
        platform: platformId(input.platform),
        account: requiredString(input.account, '平台账号标识'),
        threadId: requiredString(input.threadId, '会话 ID'),
        id: requiredString(input.id, '消息 ID'),
        direction: choice(input.direction, ['incoming', 'outgoing'], '消息方向'),
        text: requiredString(input.text, '网页可见的消息内容'),
        sentAt: input.sentAt ? new Date(input.sentAt).toISOString() : null,
        read: typeof input.read === 'boolean' ? input.read : null,
        jobId: input.jobId ?? null,
      };
      if (input.threadUrl != null) message.threadUrl = requiredWebUrl(input.threadUrl, '原会话链接');
      const row = lookup.get(message.platform, message.account, message.threadId, message.id);
      if (row) {
        const observed = JSON.parse(row.body);
        message.sentAt ??= observed.sentAt;
        message.read ??= observed.read;
        message.jobId ??= observed.jobId;
        if (message.threadUrl === undefined && observed.threadUrl !== undefined) message.threadUrl = observed.threadUrl;
      } else {
        added += 1;
        if (message.direction === 'incoming') incomingAdded += 1;
      }
      write.run(message.platform, message.account, message.threadId, message.id, JSON.stringify(message), message.sentAt ?? '');
    }
    return { seen: inputs.length, added, incomingAdded };
  });
}

export function listMessages(db, platform, account, thread) {
  return db?.prepare(`
    SELECT body FROM messages WHERE (? IS NULL OR platform = ?) AND (? IS NULL OR account = ?)
    AND (? IS NULL OR thread = ?)
    ORDER BY platform, account, thread,
      CASE WHEN min(sent_at) OVER (PARTITION BY platform, account, thread) <> '' THEN sent_at END,
      rowid
  `).all(platform ?? null, platform ?? null, account ?? null, account ?? null, thread ?? null, thread ?? null)
    .map(row => JSON.parse(row.body)) ?? [];
}
