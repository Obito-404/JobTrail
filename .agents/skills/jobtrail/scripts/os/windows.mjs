import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const options = { windowsHide: true, timeout: 5000, stdio: ['ignore','pipe','ignore'], encoding: 'utf8' };

export function bundledCodex() {
  try {
    const location = execFileSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
      'Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 -ExpandProperty InstallLocation'], options).trim();
    const bundled = join(location, 'app', 'resources', 'codex.exe');
    if (isAbsolute(location) && existsSync(bundled)) return bundled;
  } catch { /* The CLI is optional for manual use. */ }
  return null;
}

export function windowsLogin({ id, worker, directory, enabled }) {
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
  const name = 'JobTrail-' + id;
  const line = [process.execPath, worker, directory].map(s => '"' + s + '"').join(' ') + ' --launch';
  if (enabled && line.length > 260) throw new Error('启动路径过长');
  execFileSync('reg.exe', enabled
    ? ['add',key,'/v',name,'/t','REG_SZ','/d',line,'/f']
    : ['delete',key,'/v',name,'/f'], options);
}
