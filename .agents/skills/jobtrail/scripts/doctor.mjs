import { maxNavigationWait } from './access/intervals.mjs';
import { findTool } from './os/index.mjs';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { platforms } from './platforms.mjs';
import { insights } from './insights.mjs';
import { dashboardStatus } from './dashboard.mjs';
import { automationStatus } from './automation.mjs';
import { databaseName, defaultPrefs, educationLabels, formatCompanySize, hasResumeDocument, openStore, readProfile } from './store.mjs';

const platformLabels = {
  signed_in: '已确认登录',
  needs_login: '需要在 ego-browser 登录',
  blocked: '网页需要手动验证或暂时限制访问',
  unavailable: '本次无法访问平台网页',
  unknown: '网页未提供足够信息确认登录状态',
  not_checked: '本次未检查登录状态',
};

function runEgo(args, timeout) {
  return spawnSync(findTool('ego-browser') ?? 'ego-browser', args, { encoding: 'utf8', timeout, windowsHide: true });
}

function egoOutput(result) {
  return [result.stdout, result.stderr].filter(Boolean).join('\n');
}

function browserLine(output, prefix) {
  return output?.split(/\r?\n/).findLast(line => line.startsWith(prefix))?.slice(prefix.length);
}

function checkLogins(ids,directory) {
  const module = JSON.stringify(new URL('./platforms.mjs', import.meta.url).href);
  const probe = runEgo(['nodejs', '-e', `await (await import(${module})).probeLogins(${JSON.stringify(ids)},${JSON.stringify(directory)})`],
    6000 + (16000+maxNavigationWait) * ids.length);
  const output = egoOutput(probe);
  const id = browserLine(output, 'JOBTRAIL_SPACE ');
  const userControlsBrowser = output.includes('JOBTRAIL_USER_CONTROL');
  let cleanup;
  if (id && /^JobTrail doctor \d+-[a-z0-9]+$/.test(id) && !userControlsBrowser) {
    const close = runEgo(['nodejs', '-e', `await (await import(${module})).closeProbe(${JSON.stringify(id)})`], 10000);
    if (close.error || close.status !== 0) cleanup = '浏览器未能自动收起检查页面';
  }
  const json = browserLine(output, 'JOBTRAIL_LOGIN ');
  if (!json) {
    return {
      status: 'unavailable',
      message: '未取得浏览器检测结果，请检查 ego-browser 是否可连接',
      cleanup,
      logins: {},
    };
  }
  return {
    status: userControlsBrowser ? 'paused' : 'ready',
    message: userControlsBrowser ? '浏览器已转由用户操作' : '已连接 ego-browser',
    cleanup,
    logins: JSON.parse(json),
  };
}

function checkDataDirectory(directory) {
  try {
    let parent = directory;
    while (!existsSync(parent)) {
      const next = dirname(parent);
      if (parent === next) throw new Error();
      parent = next;
    }
    if (!statSync(parent).isDirectory()) throw new Error();
    accessSync(parent, constants.R_OK | constants.W_OK);
    return { status: 'ready', message: existsSync(directory) ? '数据目录可访问' : '首次保存时会建立数据目录' };
  } catch {
    return { status: 'unavailable', message: '请使用可读写的数据目录' };
  }
}

function inspectStore(DatabaseSync, directory) {
  const emptyProfile = { preferences: defaultPrefs, applyGrants: [], resumes: [] };
  if (!DatabaseSync) return { status: 'not_checked', profile: emptyProfile };
  let db;
  try {
    db = openStore(DatabaseSync, directory);
    if (!db) return { status: 'missing', profile: emptyProfile };
    const { config, next, changed, issues } = automationStatus(db);
    return { status: 'ready', profile: readProfile(db), summary: insights(db).summary,
      automation: { enabled:config.enabled, next, changed, issues } };
  } catch {
    return { status: 'unavailable', profile: emptyProfile };
  } finally {
    db?.close();
  }
}

export async function inspectSqlite() {
  let DatabaseSync;
  let sqlite;
  try {
    const driver = await import('node:sqlite');
    const test = new driver.DatabaseSync(':memory:');
    try {
      test.exec('CREATE TABLE probe (value INTEGER); INSERT INTO probe VALUES (1)');
      const row = test.prepare('SELECT value, sqlite_version() AS version FROM probe').get();
      if (row.value !== 1) throw new Error();
      DatabaseSync = driver.DatabaseSync;
      sqlite = { status: 'ready', version: row.version, message: 'SQLite 读写通过' };
    } finally {
      test.close();
    }
  } catch {
    sqlite = { status: 'missing', message: '当前 Node 无法使用 node:sqlite，请使用带该模块的 Node.js 22 或更新版本' };
  }

  return { DatabaseSync, sqlite };
}

export function inspectBrowser() {
  const ego = runEgo(['--version'], 5000);
  return ego.status === 0 && !ego.error
    ? { status: 'ready', version: egoOutput(ego).match(/^ego-browser\s+\S+/m)?.[0] }
    : { status: ego.error?.code === 'ENOENT' ? 'missing' : 'unavailable',
      message: ego.error?.code === 'ENOENT' ? '未找到 ego-browser 命令，请安装或检查 PATH' : 'ego-browser 命令无法运行' };
}

export async function doctor(directory, requestedPlatforms, localOnly) {
  const { DatabaseSync, sqlite } = await inspectSqlite();
  const saved = inspectStore(DatabaseSync, directory);
  const cli = inspectBrowser();
  const cliReady = cli.status === 'ready';
  const { preferences, applyGrants, resumes, activeAccounts = [] } = saved.profile;
  const ids = requestedPlatforms.length ? requestedPlatforms : Object.keys(platforms);
  const browser = localOnly || !cliReady || !ids.length
    ? { status: 'not_checked', message: '本次未连接浏览器', logins: {} }
    : checkLogins(ids,directory);
  const unknownLocalData = saved.status === 'unavailable' || saved.status === 'not_checked';
  const { monthlyMinCny, monthlyMaxCny, educationMax } = preferences;
  const missingPrefs = [
    ...(preferences.locations.length ? [] : ['工作地点']),
    ...(preferences.roles.length ? [] : ['求职方向']),
    ...(monthlyMinCny === null && monthlyMaxCny == null ? ['薪酬范围'] : []),
  ];
  let salaryRequirement = '未设置';
  if (unknownLocalData) salaryRequirement = '未检查';
  else if (monthlyMinCny > 0 && monthlyMaxCny > 0) salaryRequirement = `${monthlyMinCny}–${monthlyMaxCny} 元/月`;
  else if (monthlyMinCny > 0) salaryRequirement = `${monthlyMinCny} 元/月起`;
  else if (monthlyMaxCny > 0) salaryRequirement = `${monthlyMaxCny} 元/月以内`;
  else if (monthlyMinCny === 0) salaryRequirement = '不限';
  let educationRequirement = '未设置';
  if (unknownLocalData) educationRequirement = '未检查';
  else if (educationMax === 'any') educationRequirement = '不限';
  else if (educationMax) educationRequirement = `${educationLabels[educationMax]}及以下`;
  const [resume] = resumes;
  const resumeReady = hasResumeDocument(resume);
  return {
    node: { status: 'ready', version: process.version },
    sqlite,
    dashboard: dashboardStatus(),
    automation: saved.automation ?? (unknownLocalData ? null : { enabled:false, next:null, changed:[], issues:[] }),
    scriptsUrl: new URL('./', import.meta.url).href,
    dataDirectory: { path: directory, ...checkDataDirectory(directory) },
    database: {
      status: saved.status,
      path: join(directory, databaseName),
      message: { ready: '可读取本地档案', missing: '尚无本地求职档案', unavailable: '本地数据库无法读取',
        not_checked: 'SQLite 不可用，未检查本地档案' }[saved.status],
    },
    egoBrowser: cli,
    homeConfigured: saved.profile.homeConfigured ?? false,
    summary: saved.summary ?? null,
    browser: { status: browser.status, message: browser.message, cleanup: browser.cleanup },
    preferences: {
      ...preferences,
      status: unknownLocalData ? 'not_checked' : missingPrefs.length ? 'missing' : 'ready',
      missing: unknownLocalData ? [] : missingPrefs,
      salaryRequirement,
      educationRequirement,
      companySizeRequirement: unknownLocalData ? '未检查' : formatCompanySize(preferences.companySize),
    },
    resume: {
      status: unknownLocalData ? 'not_checked' : resumeReady ? 'ready' : resume ? 'needs_file' : 'missing',
      label: resume?.label ?? null,
      versions: resumes.length,
      usableVersions: Number(resumeReady),
      message: unknownLocalData ? '未检查简历档案' : resumeReady ? '已有当前简历'
        : resume ? '已有简历要点，可补充简历正文或原件' : '请上传简历或从已登录的平台读取',
    },
    platforms: ids.map(id => {
      const status = browser.logins[id] || (browser.status === 'unavailable' ? 'unavailable' : 'not_checked');
      const activeAccount = activeAccounts.find(account => account.platform === id) ?? null;
      const matches = grant => grant.platform === id && grant.account === activeAccount?.account;
      const grants = applyGrants.filter(matches);
      const authorization = entries => {
        if (unknownLocalData) return 'not_checked';
        return entries?.some(matches) ? 'configured' : 'not_authorized';
      };
      return {
        id,
        name: platforms[id].name,
        login: status,
        message: platformLabels[status],
        activeAccount,
        autoApply: authorization(grants),
        autoReply: authorization(saved.profile.replyGrants),
        autoFollowup: authorization(saved.profile.followupGrants),
        limits: grants.map(grant => grant.maxPerDay),
      };
    }),
  };
}
