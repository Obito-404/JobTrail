// Simulate a first invocation with an isolated home, no global Node on PATH and no ego lite.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { unzipSync } from 'fflate';

const windows = process.platform === 'win32';
const root = mkdtempSync(join(tmpdir(), 'jt-skill-'));
const cwd = join(root, 'jobtrail');
const home = join(root, 'user');
const env = { ...process.env, LOCALAPPDATA: home, HOME: home, USERPROFILE: home };
delete env.JOBTRAIL_RUN_ID;
delete env.JOBTRAIL_DATA_DIR;
for (const key of Object.keys(env)) if (/^path$/i.test(key)) delete env[key];
env.PATH = windows ? join(env.SystemRoot, 'System32') : '/usr/bin:/bin:/usr/sbin:/sbin';
const shell = windows ? join(env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe') : '/bin/sh';
function invoke(check, full = false) {
  const args = windows
    ? ['-NoProfile', '-ExecutionPolicy','Bypass','-File','scripts/setup.ps1',...(full ? [] : ['-DashboardOnly']),check ? '-Inspect' : '-NoOpen']
    : ['scripts/setup.sh', ...(full ? [] : ['--dashboard-only']), check ? '--inspect' : '--no-open'];
  return execFileSync(shell, args, { cwd, env, windowsHide: true, timeout: 360000,
    encoding: 'utf8', stdio: ['ignore', check ? 'pipe' : 'inherit', 'inherit'] });
}
try {
  mkdirSync(home);
  const release = unzipSync(readFileSync(new URL('../dist/jobtrail-skill.zip', import.meta.url)));
  for (const [path, contents] of Object.entries(release)) {
    const target = resolve(root, path);
    assert.ok(target.startsWith(cwd + sep));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contents, { flag: 'wx' });
  }
  const initial = JSON.parse(invoke(true, true));
  assert.equal(initial.status, 'needs_install');
  if (windows) {
    assert.deepEqual(initial.missing,['runtime','egoBrowser']);
    assert.deepEqual(initial.pending,['dashboard']);
  }
  const first = JSON.parse(invoke(true));
  assert.equal(first.status, 'needs_install');
  assert.ok(!first.missing.includes('egoBrowser'));
  if (windows) assert.deepEqual(first.missing, ['runtime']);
  assert.ok(!existsSync(join(cwd, 'dashboard/node_modules')));
  invoke(false);
  const ready = JSON.parse(invoke(true));
  assert.equal(ready.status, 'ready');
  if (windows) assert.deepEqual(JSON.parse(invoke(true, true)).missing, ['egoBrowser']);
  if (first.missing.includes('runtime')) assert.ok(ready.nodePath.startsWith(home + sep));
  const report = JSON.parse(execFileSync(ready.nodePath, ['scripts/jobs.mjs','doctor','--local'], {
    cwd, env, windowsHide: true, encoding: 'utf8',
  }));
  assert.equal(report.database.status, 'missing');
  assert.equal(report.dashboard.status, 'ready');
  assert.equal(report.browser.status, 'not_checked');
  assert.equal(report.platforms.length,4);
  assert.equal(report.automation.enabled,false);
  const profile = JSON.parse(execFileSync(ready.nodePath, ['scripts/jobs.mjs','profile'], {
    cwd, env, windowsHide:true, encoding:'utf8',
  }));
  assert.deepEqual(profile.preferences.platforms,['51job']);
  assert.deepEqual(profile.search.missing,['工作地点','求职方向','薪酬范围']);
  for (const key of ['resumes','activeAccounts','applyGrants','replyGrants','followupGrants']) {
    assert.deepEqual(profile[key],[]);
  }
  console.log('独立 Skill 初始化、复查和本地 doctor 通过。');
} finally {
  if (dirname(root) === resolve(tmpdir())) rmSync(root, { recursive: true, force: true, maxRetries: 4 });
}
