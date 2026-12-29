import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, isAbsolute, join } from 'node:path';
import { normalizeGreeting } from './greetings.mjs';
import { outboundStatus } from './outbound.mjs';
import { choice, companySizePreference, dataRevision, defaultPrefs, educationChoices, educationLabels, employerKey, formatCompanySize, nonnegativeInteger, platformId, requiredString, requiredWebUrl, saveSetting, setting, stringList, timestamp, transaction } from './core.mjs';
import { platforms } from './platforms.mjs';
import { legacyWeekendMode, normalizeWorkSchedule, workScheduleLabels } from './work-schedule.mjs';
import { interviewCompanyRules, interviewExclusions } from './interviews.mjs';
import { allowedReviewCategoryLabels } from './review-reasons.mjs';

const activeResumeSetting = 'activeResumeId';

export function activeAccounts(db) {
  return setting(db, 'activeAccounts', []);
}

function selectedAccounts(db, prefs) {
  return activeAccounts(db).filter(a => prefs.platforms.includes(a.platform))
    .map(({platform, account}) => ({platform, account}));
}

export const manualApplyRequiredFields = { roles:'求职方向', locations:'工作地点' };

function manualApplyPauseReason(prefs) {
  const missing = Object.keys(manualApplyRequiredFields).filter(key => !prefs[key].length).map(key => manualApplyRequiredFields[key]);
  return missing.length ? '缺少' + missing.join('和') : null;
}

// This opt-in is for searches the user starts in chat. A plan or a host
// task has its own grants, and changing search filters never adds accounts.
function manualApplyPolicy(db, prefs) {
  const saved = setting(db, 'manualApply', null);
  const mode = saved?.mode ?? 'ask';
  if (mode !== 'direct') return { mode, accounts:[] };
  const accounts = selectedAccounts(db, prefs).filter(a => saved.accounts.some(
    item => item.platform === a.platform && item.account === a.account
  ));
  return { mode, accounts, revision:saved.revision, pausedReason:manualApplyPauseReason(prefs) };
}

export function manualApplyStatus(db, prefs = effectivePrefs(db)) {
  const { mode, accounts, pausedReason } = manualApplyPolicy(db, prefs);
  const platforms = accounts.map(a => a.platform);
  return pausedReason ? { mode, platforms, pausedReason } : { mode, platforms };
}

export function manualApplyGrant(db, platform, account) {
  const scope = effectivePrefs(db);
  const { accounts, pausedReason, revision } = manualApplyPolicy(db, scope);
  if (pausedReason || !accounts.some(a => a.platform === platform && a.account === account)) return null;
  return { scope, maxPerDay:null, revision };
}

export function saveManualApply(db, mode, versions) {
  return editProfile(db,{preferences:{manualApply:mode},versions}).manualApply;
}

// The preferences editor calls this inside the same write as its filter edits.
export function writeManualApply(db, mode) {
  choice(mode, ['ask','skip','direct'], '手动搜岗后的投递方式');
  const prefs = effectivePrefs(db);
  const accounts = mode === 'direct' ? selectedAccounts(db, prefs) : [];
  if (mode === 'direct') {
    const pausedReason = manualApplyPauseReason(prefs);
    if (pausedReason) throw new Error(pausedReason + '，请补全后再开启直接投递');
    if (!accounts.length) throw new Error('请先核实至少一个已选求职平台的账号');
  }
  saveSetting(db, 'manualApply', { mode, accounts, revision:randomUUID() });
  return manualApplyStatus(db, prefs);
}

export function saveActiveAccount(db, input) {
  const platform = platformId(input.platform);
  const account = requiredString(input.account, '当前平台账号标识');
  const record = { platform, account, label: requiredString(input.label ?? account, '账号显示名称'),
    checkedAt: timestamp(input.checkedAt ?? new Date().toISOString(), '账号核对时间'),
    evidence: requiredString(input.evidence, '当前登录账号核对依据') };
  if (input.sourceUrl != null) record.sourceUrl = requiredWebUrl(input.sourceUrl, '账号核对来源');
  return transaction(db, () => {
    const accounts = activeAccounts(db);
    const previous = accounts.find(item => item.platform === platform);
    if (previous?.checkedAt > record.checkedAt) return previous;
    saveSetting(db, 'activeAccounts', [...accounts.filter(item => item.platform !== platform), record]);
    return record;
  });
}

export function assertActiveAccount(db, platform, account) {
  const current = activeAccounts(db).find(item => item.platform === platform);
  if (current && current.account !== account) {
    throw new Error(`当前平台账号标识为 ${current.account}，切换登录账号后先核实并用 account-save 更新`);
  }
}

export function hasResumeDocument(resume) {
  return Boolean(resume?.content || (resume?.file && existsSync(resume.file)));
}

export function currentResumeRow(db) {
  if (!db) return null;
  const activeId = setting(db, activeResumeSetting, null);
  const active = activeId ? db.prepare('SELECT id, body FROM resumes WHERE id = ?').get(activeId) : null;
  if (active) return active;
  const versions = db.prepare('SELECT id, body FROM resumes ORDER BY rowid DESC').all();
  return versions.find(version => hasResumeDocument(JSON.parse(version.body))) ?? versions[0] ?? null;
}

function resumeSummary(db) {
  const activeId = setting(db, activeResumeSetting, null);
  if (activeId) {
    const info = db.prepare("SELECT id, json_extract(body, '$.label') AS label FROM resumes WHERE id=?").get(activeId);
    if (info) return [{ ...info }];
  }
  // Older archives may not have an explicit active version yet.
  const row = currentResumeRow(db);
  return row ? [{ id:row.id, label:JSON.parse(row.body).label }] : [];
}

// Both editors use the same tokens. Ignore account probe times, but bind a
// direct-apply authorization to the accounts and conditions actually reviewed.
export function profileFields(db) {
  const preferences = effectivePrefs(db);
  const accounts = activeAccounts(db).map(({platform,account,label})=>({platform,account,label}))
    .sort((a,b)=>a.platform.localeCompare(b.platform));
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const versions = Object.fromEntries(Object.entries(preferences).map(([key,value])=>[key,digest(value)]));
  versions.manualApply = digest([setting(db,'manualApply',null),accounts,preferences]);
  return {preferences,accounts,versions};
}

export function readProfile(db, override, { brief = false, editable = false } = {}) {
  const fields = editable ? profileFields(db) : null;
  const preferences = fields?.preferences ?? effectivePrefs(db);
  const summary = {
    preferences,
    ...(editable ? {versions:fields.versions,dataRevision:dataRevision(db)} : {}),
    outbound: outboundStatus(db),
    manualApply: manualApplyStatus(db, preferences),
    search: describeSearch(override ? effectivePrefs(db, override) : preferences),
    homeConfigured: Boolean(setting(db, 'dashboardHome', null)),
  };
  if (brief) return { ...summary, resumes:resumeSummary(db) };
  const row = currentResumeRow(db);
  const resumes = [];
  if (row) {
    const resume = JSON.parse(row.body);
    delete resume.online;
    delete resume.format; // The dashboard keeps styling separate from the text used for matching.
    delete resume.typography;
    resumes.push({ ...resume, id: row.id });
  }
  return {
    ...summary,
    applyGrants: setting(db, 'applyGrants', []),
    replyGrants: setting(db, 'replyGrants', []),
    followupGrants: setting(db, 'followupGrants', []),
    activeAccounts: activeAccounts(db),
    resumes,
  };
}

function kilometers(value) {
  if (value === null || (Number.isFinite(value) && value > 0)) return value;
  throw new Error('距离应为正数，单位为公里。清除时用 null');
}

export { employerKey } from './core.mjs';

function companies(input) {
  if (!Array.isArray(input)) throw new Error('公司偏好应为列表');
  const rules = new Map();
  for (const item of input) {
    const name = requiredString(item?.name, '公司名称');
    const mode = choice(item.mode, ['blocked', 'avoid', 'prefer', 'remove'], '公司偏好');
    const key = employerKey(name);
    if (mode === 'remove') {
      rules.delete(key);
      continue;
    }
    const rule = { name, mode };
    const reason = item.reason === undefined ? rules.get(key)?.reason : item.reason;
    if (mode === 'blocked' && reason != null && reason !== '') {
      rule.reason = choice(reason, ['declined', 'interview_failed'], '屏蔽原因');
    }
    rules.set(key, rule);
  }
  return [...rules.values()];
}

export function saveCompany(db, input) {
  return transaction(db, () => {
    const prefs = effectivePrefs(db);
    prefs.companies = companies([...prefs.companies, input]);
    saveSetting(db, 'preferences', prefs);
    return prefs.companies;
  });
}

function normalizePrefs(prefs) {
  const min = nonnegativeInteger(prefs.monthlyMinCny, '薪酬下限');
  const max = nonnegativeInteger(prefs.monthlyMaxCny, '薪酬上限');
  if (max === 0) throw new Error('薪酬上限应为正整数，清除时用 null');
  if (min !== null && max !== null && min > max) throw new Error('薪酬下限不能超过上限');
  const legacy = choice(prefs.doubleWeekend, ['any', 'prefer', 'require'], '双休偏好');
  const schedule = normalizeWorkSchedule(prefs.schedule, legacy);
  const allowedReview = stringList(prefs.allowReviewCategories, '允许投递的待核实条件')
    .map(label => choice(label, allowedReviewCategoryLabels, '允许投递的待核实条件'));
  if (prefs.maxDistanceKm && prefs.preferredDistanceKm > prefs.maxDistanceKm) {
    throw new Error('优先距离不能大于最大距离');
  }
  return {
    greeting: normalizeGreeting(prefs.greeting),
    maxDistanceKm: kilometers(prefs.maxDistanceKm),
    preferredDistanceKm: kilometers(prefs.preferredDistanceKm),
    unknownDistance: choice(prefs.unknownDistance, ['keep', 'review', 'exclude'], '距离未知时的处理'),
    preferredAreas: stringList(prefs.preferredAreas, '优先区域'),
    excludedAreas: stringList(prefs.excludedAreas, '排除区域'),
    companies: companies(prefs.companies),
    followupDays: nonnegativeInteger(prefs.followupDays ?? 3, '跟进间隔'),
    maxFollowups: nonnegativeInteger(prefs.maxFollowups ?? 2, '跟进次数'),
    locations: stringList(prefs.locations, 'locations'),
    roles: stringList(prefs.roles, 'roles'),
    monthlyMinCny: min === 0 && max !== null ? null : min,
    monthlyMaxCny: max,
    doubleWeekend: legacyWeekendMode(schedule),
    schedule,
    platforms: stringList(prefs.platforms, 'platforms').map(platformId),
    educationMax: prefs.educationMax == null ? null : choice(prefs.educationMax, educationChoices, '岗位学历上限'),
    companySize: companySizePreference(prefs.companySize),
    allowReviewCategories: allowedReviewCategoryLabels.filter(label => allowedReview.includes(label)),
    required: stringList(prefs.required, 'required'),
    preferred: stringList(prefs.preferred, 'preferred'),
  };
}

export function effectivePrefs(db, override) {
  const saved = { ...defaultPrefs, ...setting(db, 'preferences', {}) };
  const prefs = { ...saved, ...override };
  if (override?.monthlyMinCny === 0 && !Object.hasOwn(override, 'monthlyMaxCny')) prefs.monthlyMaxCny = null;
  // An older caller may still explicitly replace the entire weekend preference.
  if (Object.hasOwn(override ?? {}, 'doubleWeekend') && !Object.hasOwn(override, 'schedule')) prefs.schedule = null;
  if (override?.greeting && typeof override.greeting === 'object' && !Array.isArray(override.greeting)) {
    prefs.greeting = { ...saved.greeting, ...override.greeting };
  }
  const normalized = normalizePrefs(prefs);
  const exclusions = interviewExclusions(db);
  if (exclusions.length) normalized[interviewCompanyRules] = exclusions;
  return normalized;
}

export function describeSearch(prefs) {
  const { locations, roles, monthlyMinCny: min, monthlyMaxCny: max, schedule, educationMax } = prefs;
  let salary = '';
  if (min > 0 && max > 0) salary = `${min}–${max} 元/月`;
  else if (min > 0) salary = `${min} 元/月起`;
  else if (max > 0) salary = `${max} 元/月以内`;
  else if (min === 0) salary = '薪酬不限';
  return {
    summary: [
      locations.includes('不限') ? '地点不限' : locations.join('、'),
      roles.includes('不限') ? '方向不限' : roles.join('、'),
      min > 0 || max > 0 ? '招聘月薪下限 ' + salary : salary,
      schedule.accepted.map(id => workScheduleLabels[id]).join('或'),
      schedule.preferred && `${workScheduleLabels[schedule.preferred]}优先`,
      educationMax && educationMax !== 'any' && `${educationLabels[educationMax]}及以下`,
      prefs.companySize && prefs.companySize.mode !== 'any' && `公司规模 ${formatCompanySize(prefs.companySize)}`,
      prefs.allowReviewCategories?.length && `允许待核实投递 ${prefs.allowReviewCategories.join('、')}`,
      prefs.companySize?.mode === 'require' && prefs.allowReviewCategories?.includes('公司条件') && '人数跨区间须先核实',
      prefs.platforms.map(id => platforms[id].name).join('、'),
    ].filter(Boolean).join(' · '),
    missing: [
      !locations.length && '工作地点',
      !roles.length && '求职方向',
      !salary && '薪酬范围',
      !prefs.platforms.length && '求职平台',
    ].filter(Boolean),
  };
}

export function validatedPreferences(db, changes) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes) ||
      Object.keys(changes).some(key=>!Object.hasOwn(defaultPrefs,key))) throw new Error('包含不支持的偏好字段');
  if (changes.greeting !== undefined && (!changes.greeting || typeof changes.greeting !== 'object' ||
      Array.isArray(changes.greeting) || Object.keys(changes.greeting).some(k=>!['style','template'].includes(k)))) {
    throw new Error('请检查招呼设置');
  }
  if (changes.companies !== undefined) {
    if (!Array.isArray(changes.companies)) throw new Error('请检查公司名单。');
    const names = new Set();
    for (const entry of changes.companies) {
      const name = employerKey(requiredString(entry?.name,'公司名'));
      if (names.has(name)) throw new Error('公司名单中有重名项，请合并后保存。');
      names.add(name);
    }
  }
  if (['followupDays','maxFollowups'].some(k=>Object.hasOwn(changes,k) && changes[k]==null)) {
    throw new Error('请填写跟进间隔和次数，或将次数设为 0 暂停跟进。');
  }
  return effectivePrefs(db,changes);
}

// Compare and merge under the same write lock. Only submitted fields compete.
// The optional projection lets a web save return the exact version it committed.
export function editProfile(db, {preferences = {},versions,resume,currentId}, project) {
  return transaction(db, () => {
    const {manualApply,...filters} = preferences;
    const keys = Object.keys(preferences);
    // These legacy shortcuts also replace a second field in effectivePrefs.
    if (filters.monthlyMinCny===0 && !keys.includes('monthlyMaxCny')) keys.push('monthlyMaxCny');
    if (keys.includes('doubleWeekend') && !keys.includes('schedule')) keys.push('schedule');
    const conflicts = [];
    // A first CLI import has no previous settings. Decide this under the lock.
    const initial = versions === null && !Object.hasOwn(preferences,'manualApply') && !setting(db,'preferences',null);
    if (keys.length && versions !== undefined && !initial) {
      const current = profileFields(db).versions;
      for (const key of keys) if (versions?.[key] !== current[key]) conflicts.push(key);
    }
    const previous = resume ? currentResumeRow(db) : null;
    if (resume && currentId !== undefined && currentId !== (previous?.id ?? null)) conflicts.push('resume');
    if (conflicts.length) throw Object.assign(new Error('其他窗口或聊天已修改同一项，本次没有覆盖。请重新读取 profile。'),
      {status:409,conflicts});
    const result = {};
    if (Object.keys(filters).length) {
      result.preferences = validatedPreferences(db,filters);
      saveSetting(db,'preferences',result.preferences);
    }
    if (Object.hasOwn(preferences,'manualApply')) result.manualApply = writeManualApply(db,manualApply);
    if (resume) result.resume = activateResume(db,resume(previous));
    return project ? project(db) : result;
  });
}

export function savePreferences(db, changes, versions) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes) || !Object.keys(changes).length ||
      Object.hasOwn(changes,'manualApply')) throw new Error('请提交要修改的偏好，直投方式用 manual-apply-save');
  return editProfile(db,{preferences:changes,versions}).preferences;
}

export function resumeText(input) {
  const label = requiredString(input.label, '简历版本名称');
  const facts = stringList(input.facts, '已确认的简历事实');
  if (!facts.length) throw new Error('至少填写一条已确认的简历事实');

  const resume = { label, facts };
  if (input.content != null) resume.content = requiredString(input.content, '已确认的简历正文');
  return resume;
}

// Editing the active text keeps its layout and attachment provenance. The
// original file is unusable for submission after an unverified text change.
export function reviseResume(previous, next, fromPdf) {
  if (!previous) return next;
  const original = JSON.parse(previous.body);
  if (!next.format && original.format && original.content === next.content) next.format = original.format;
  if (!next.typography && original.typography) next.typography = original.typography;
  if (original.file && !next.file) {
    for (const key of ['file','originalName','sha256']) next[key] = original[key];
    const matches = fromPdf?.id === previous.id && !fromPdf.unreadablePages.length && fromPdf.content === next.content.trim();
    if (original.fileOutdated || (original.content !== next.content && !matches)) next.fileOutdated = true;
  }
  return next;
}

export function saveResume(db, directory, input) {
  const resume = resumeText(input);
  if (!resume.content && !input.file) throw new Error('提供用户已确认的简历正文或原件');
  let content;
  if (input.file) {
    if (!isAbsolute(input.file) || !statSync(input.file).isFile()) throw new Error('使用简历原件的绝对文件路径');
    content = readFileSync(input.file);
    resume.sha256 = createHash('sha256').update(content).digest('hex');
  }
  return editProfile(db,{currentId:input.currentId,resume:previous=>{
    if (!input.file) return input.currentId ? reviseResume(previous,resume) : resume;
    // Publish a new attachment only after the version has been checked.
    const checksum = resume.sha256;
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
    return resume;
  }}).resume;
}

// Caller owns the transaction so a web edit can commit the resume and preferences together.
export function activateResume(db, resume) {
  const body = JSON.stringify(resume);
  const id = createHash('sha256').update(body).digest('hex').slice(0, 20);
  db.prepare('INSERT OR IGNORE INTO resumes VALUES (?, ?, ?)').run(id, body, new Date().toISOString());
  saveSetting(db, activeResumeSetting, id);
  return { id, ...resume };
}

// Resume bodies are immutable. Reusing a version only moves the active pointer.
export function resumeVersions(db) {
  if (!db) return [];
  const current = currentResumeRow(db)?.id;
  return db.prepare(`
    SELECT id, json_extract(body, '$.label') AS label, created_at AS createdAt
    FROM resumes ORDER BY rowid DESC
  `).all().map(row => ({ ...row, current: row.id === current }));
}

export function resumeVersion(db, id) {
  return db?.prepare('SELECT id, body, created_at AS createdAt FROM resumes WHERE id=?')
    .get(requiredString(id, '简历版本 ID')) ?? null;
}

export function restoreResume(db, { id, currentId, confirm }) {
  if (confirm !== true) throw new Error('请先预览并确认要恢复的简历');
  return transaction(db, () => {
    if (currentResumeRow(db)?.id !== requiredString(currentId, '当前简历 ID')) {
      throw new Error('当前简历已变化，请重新读取后再恢复');
    }
    const row = resumeVersion(db, id);
    if (!row) throw new Error('找不到这个简历版本');
    const resume = JSON.parse(row.body);
    if (!hasResumeDocument(resume)) throw new Error('这个版本缺少正文或可用原件');
    if (resume.file && (!existsSync(resume.file) || (resume.sha256 &&
        createHash('sha256').update(readFileSync(resume.file)).digest('hex') !== resume.sha256))) {
      throw new Error('历史简历附件缺失或校验失败，请重新提供原件');
    }
    saveSetting(db, activeResumeSetting, row.id);
    return { id: row.id, label: resume.label };
  });
}

export function saveGrant(db, input) {
  const platform = platformId(input.platform);
  const account = requiredString(input.account, '平台账号标识');
  const kind = choice(input.kind ?? 'apply', ['apply', 'reply', 'followup'], '授权类型');
  if (typeof input.enabled !== 'boolean') throw new Error('enabled 应为 true 或 false');

  return transaction(db, () => {
    const key = kind + 'Grants';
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
