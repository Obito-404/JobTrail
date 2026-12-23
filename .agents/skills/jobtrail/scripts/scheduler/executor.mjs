import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const skill = fileURLToPath(new URL('../../', import.meta.url));
// Explorer-launched dashboards do not inherit the Codex desktop app's PATH.
let cli;
let checked = 0;
export function codexPath() {
  if (cli && existsSync(cli)) return cli;
  if (Date.now() - checked < 60_000) return null;
  checked = Date.now();
  const windows = process.platform === 'win32';
  const paths = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute);
  cli = paths.map(dir => join(dir, windows ? 'codex.exe' : 'codex')).find(existsSync);
  if (!cli && windows) {
    try {
      const location = execFileSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
        'Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 -ExpandProperty InstallLocation'],
        { encoding:'utf8', timeout:4000, windowsHide:true, stdio:['ignore','pipe','ignore'] }).trim();
      const bundled = join(location, 'app', 'resources', 'codex.exe');
      if (isAbsolute(location) && existsSync(bundled)) cli = bundled;
    } catch { /* A missing executor is shown in the plan and run history. */ }
  }
  return cli ?? null;
}

// No shell, user-supplied command, transcript log or persistent Codex thread.
export function executeCodex({ directory, id, prompt, signal }) {
  const executable = codexPath();
  if (!executable) return 'cli';
  const data = resolve(directory);
  const env = { ...process.env, JOBTRAIL_DATA_DIR: data, JOBTRAIL_RUN_ID: id };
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
