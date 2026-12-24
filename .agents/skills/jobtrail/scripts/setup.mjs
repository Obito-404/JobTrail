import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { findTool } from './os/index.mjs';
import { dashboardStatus } from './dashboard.mjs';
import { inspectSqlite, inspectBrowser } from './doctor.mjs';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { windowsHide: true, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr?.toString().trim() || command + ' 执行失败，请查看上方提示。');
  return result.stdout;
}

function npm(args, options) {
  // Only pass fixed arguments to cmd.exe, never user input or working directories.
  return process.platform === 'win32'
    ? run('cmd.exe', ['/d','/c','npm.cmd', ...args], options)
    : run('npm', args, options);
}

function installDashboard(cwd) {
  const args = ['ci','--include=optional','--no-audit','--no-fund','--prefer-offline',
    '--no-update-notifier','--fetch-retries=1','--fetch-retry-mintimeout=1500'];
  const options = { cwd, stdio: ['ignore','inherit','pipe'] };
  try {
    npm(args, options);
  } catch (error) {
    // Keep the lockfile's exact versions and integrity checks on the second attempt.
    if (!/ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|ERR_SOCKET_TIMEOUT|FETCH_ERROR|E5\d\d/.test(error.message)) throw error;
    console.log('下载中断，正在通过 npm 官方源重试 …');
    npm([...args,'--registry=https://registry.npmjs.org/','--replace-registry-host=always'], options);
  }
}

// Check all components in scope without opening a database, browser or installer.
async function inspect(scope) {
  const missing = [];
  const problems = [];
  const [major, minor] = process.versions.node.split('.').map(Number);
  const { sqlite } = await inspectSqlite();
  let npmVersion;
  try {
    npmVersion = npm(['--version'], { stdio: 'pipe', encoding: 'utf8', timeout: 15000 }).trim();
  } catch { /* The host bootstrap can supply a private runtime. */ }
  if (!npmVersion || major < 22 || (major === 22 && minor < 13) || sqlite.status !== 'ready') missing.push('runtime');
  const dashboard = scope === 'core' ? undefined : dashboardStatus();
  if (dashboard?.status === 'unavailable') problems.push('看板文件不完整，请使用包含 dashboard 的完整 Skill 包。');
  if (dashboard?.status === 'needs_install') missing.push('dashboard');
  const browser = scope === 'full' ? inspectBrowser() : undefined;
  const egoPath = browser && findTool('ego-browser');
  if (browser?.status === 'missing') missing.push('egoBrowser');
  if (browser?.status === 'unavailable') problems.push(browser.message);
  if (browser?.status === 'ready') {
    try {
      run(egoPath ?? 'ego-browser', ['skill'], { stdio: 'ignore', timeout: 15000 });
    } catch { problems.push('ego lite 无法提供操作指南，请检查首次引导和版本。'); }
  }
  return {
    status: problems.length ? 'blocked' : missing.length ? 'needs_install' : 'ready',
    scope, missing, problems, nodePath: process.execPath, node: process.version,
    npm: npmVersion, sqlite: sqlite.status, dashboardPath: dashboard?.path,
    egoPath, egoBrowser: browser?.status,
  };
}

async function setup() {
  const { values } = parseArgs({ options: {
    inspect: { type: 'boolean' }, 'check-only': { type: 'boolean' }, 'core-only': { type: 'boolean' },
    'dashboard-only': { type: 'boolean' }, 'no-open': { type: 'boolean' },
  } });
  if (values['core-only'] && values['dashboard-only']) throw new Error('请选择一种检查范围。');
  const scope = values['core-only'] ? 'core' : values['dashboard-only'] ? 'dashboard' : 'full';
  let state = await inspect(scope);
  if (values.inspect) {
    console.log(JSON.stringify(state));
    return;
  }
  if (state.problems.length) throw new Error(state.problems.join(' '));
  if (state.missing.includes('runtime')) throw new Error('需要带 npm、SQLite 的 Node.js 22.13 或更高版本。');
  console.log('Node.js ' + state.node + ' · npm ' + state.npm + ' · SQLite 已就绪。');
  if (scope === 'core') return;
  const check = values['check-only'];
  if (state.missing.includes('dashboard') && !check) {
    console.log('正在安装看板、简历与地图依赖 …');
    installDashboard(state.dashboardPath);
    state = await inspect(scope);
  }
  if (state.missing.includes('dashboard')) throw new Error('看板依赖缺失或版本不符。');
  console.log('看板依赖已就绪。');
  if (scope === 'dashboard') {
    if (!check && !values['no-open']) run(process.execPath, ['--disable-warning=ExperimentalWarning', join(state.dashboardPath, 'start.mjs'), '--open']);
    return;
  }

  if (state.missing.includes('egoBrowser') && !check) {
    console.log('正在准备 ego lite，请留意系统权限提示和应用首次引导。');
    const script = name => fileURLToPath(new URL('./os/install-ego.' + name, import.meta.url));
    if (process.platform === 'win32') run('powershell.exe', ['-NoProfile','-ExecutionPolicy','Bypass','-File',script('ps1')]);
    else if (process.platform === 'darwin') run('/bin/sh', [script('sh')]);
    else throw new Error('当前系统不支持自动安装 ego lite。');
    state = await inspect(scope);
  }
  if (state.status !== 'ready') throw new Error(state.problems.join(' ') ||
    (check ? '缺少 ego-browser。' : '尚未检测到 ego-browser，请在 ego lite 中完成首次引导。'));
  console.log('JobTrail 本机环境已就绪。');
}

setup().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
