import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { findTool } from '../os/index.mjs';
import { delimiter, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const skill = fileURLToPath(new URL('../../', import.meta.url));
// Explorer-launched dashboards do not inherit the Codex desktop app's PATH.
let cli;
let checked = 0;
export function codexPath(refresh = false) {
  if (cli && existsSync(cli)) return cli;
  if (!refresh && Date.now() - checked < 60_000) return null;
  checked = Date.now();
  cli = findTool('codex');
  return cli;
}

// The CLI may print account or key details. Only return a fixed status and hint.
export async function codexLoginStatus(executable = codexPath(true), run = execFile) {
  if (!executable) return { status:'missing', message:'未找到 Codex CLI，请先安装并登录。' };
  return new Promise(resolve => {
    run(executable, ['login','status'], {
      cwd:skill, windowsHide:true, timeout:8000, maxBuffer:64*1024, encoding:'utf8',
    }, (error, stdout, stderr) => {
      if (!error) return resolve({ status:'ready', message:'Codex CLI 已登录' });
      if (error.code === 'ENOENT') return resolve({ status:'missing', message:'未找到 Codex CLI，请先安装并登录。' });
      if (!error.killed && /not logged in|please log in|未登录/i.test(stdout + '\n' + stderr)) {
        return resolve({ status:'signed_out', message:'Codex CLI 尚未登录，请在本机完成 codex login。' });
      }
      resolve({ status:'unknown', message:'无法确认 Codex CLI 登录状态，请检查本机配置后重试。' });
    });
  });
}

export async function checkPlanLogin(input, check = codexLoginStatus) {
  if (input?.pause === true || input?.config?.enabled !== true) return;
  const login = await check();
  if (login.status !== 'ready') throw new Error(login.message);
}

// No shell, user-supplied command, transcript log or persistent Codex thread.
export function executeCodex({ directory, id, prompt, signal }) {
  const executable = codexPath();
  if (!executable) return 'cli';
  const data = resolve(directory);
  const env = { ...process.env, JOBTRAIL_DATA_DIR: data, JOBTRAIL_RUN_ID: id };
  // The Skill may have installed a private Node runtime outside the user's PATH.
  const ego = findTool('ego-browser');
  env.PATH = [dirname(process.execPath), ego && dirname(ego), env.PATH].filter(Boolean).join(delimiter);
  delete env.CODEX_THREAD_ID;
  const args = ['exec', '--ephemeral', '--skip-git-repo-check', '--color', 'never', '--cd', skill,
    '--sandbox', 'workspace-write', '--add-dir', data, '-c', 'sandbox_workspace_write.network_access=true',
    '-c', 'shell_environment_policy.set.JOBTRAIL_RUN_ID=' + JSON.stringify(id),
    '-c', 'shell_environment_policy.set.JOBTRAIL_DATA_DIR=' + JSON.stringify(data), '-'];
  return new Promise(resolveExit => {
    const child = spawn(executable, args, { cwd: skill, env, windowsHide: true, stdio: ['pipe','ignore','pipe'], signal });
    let auth = false;
    child.stderr.on('data', chunk => { if (/not logged in|please log in|unauthorized|authentication failed/i.test(String(chunk))) auth = true; });
    child.once('error', error => resolveExit(error.code === 'ENOENT' ? 'cli' : 'error'));
    child.once('close', code => resolveExit(code === 0 ? null : auth ? 'auth' : 'error'));
    child.stdin.on('error', () => {});
    child.stdin.end(prompt, 'utf8');
  });
}
