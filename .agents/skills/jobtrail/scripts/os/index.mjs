import { spawn } from 'node:child_process';
import { accessSync, constants, statSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { bundledCodex, windowsLogin } from './windows.mjs';
import { macLogin } from './macos.mjs';

export function dataDirectory(override) {
  const local = process.platform === 'win32' && process.env.LOCALAPPDATA;
  return resolve(override ?? (local ? join(local, 'JobTrail') : join(homedir(), '.jobtrail')));
}

export function openUrl(url) {
  const command = { win32: 'explorer.exe', darwin: '/usr/bin/open', linux: 'xdg-open' }[process.platform];
  const fallback = () => console.error('请手动打开 ' + url);
  if (!command) return fallback();
  const child = spawn(command, [url], { stdio: 'ignore', windowsHide: true });
  child.once('error', fallback);
  child.unref();
}

// Finder and login jobs may not inherit the interactive shell's PATH.
function searchPaths() {
  const paths = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute);
  if (process.platform === 'win32') paths.push(join(homedir(), '.local/share/ego/active_version_dir'));
  if (process.platform === 'darwin') paths.push(dirname(process.execPath),
    '/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local/bin'),
    join(homedir(), '.local/share/ego/active_version_dir'));
  return paths;
}

export function findTool(name) {
  const windows = process.platform === 'win32';
  const candidates = searchPaths().map(dir => join(dir, windows ? name + '.exe' : name));
  if (process.platform === 'darwin' && name === 'codex') {
    candidates.push('/Applications/Codex.app/Contents/Resources/codex',
      join(homedir(), 'Applications/Codex.app/Contents/Resources/codex'));
  }
  if (process.platform === 'darwin' && name === 'ego-browser') {
    for (const base of ['/Applications', join(homedir(), 'Applications')]) {
      const frameworks = join(base, 'ego lite.app/Contents/Frameworks');
      try {
        for (const folder of readdirSync(frameworks).filter(name => name.endsWith('.framework'))) {
          candidates.push(join(frameworks, folder, 'Versions/Current/Helpers/ego-browser'));
        }
      } catch { /* The app may be installed in the other location. */ }
    }
  }
  for (const file of candidates) {
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch { /* Try the next PATH entry. */ }
  }
  if (windows && name === 'codex') return bundledCodex();
  return null;
}

export const loginHandler = { darwin: macLogin, win32: windowsLogin }[process.platform];
