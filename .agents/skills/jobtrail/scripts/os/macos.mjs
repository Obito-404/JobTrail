import { randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const xml = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// launchd reads this file at the next login. Run the worker directly so launchd
// owns its lifetime. The current session already has an independent worker.
export function macLogin({ id, worker, directory, enabled, tools = [] }, home = homedir()) {
  const folder = join(home, 'Library', 'LaunchAgents');
  const label = 'local.jobtrail.worker.' + id;
  const path = join(folder, label + '.plist');
  if (!enabled) return rmSync(path, { force: true });
  const args = [process.execPath, worker, directory, '--login'];
  const paths = new Set([dirname(process.execPath), ...tools.filter(Boolean).map(p => dirname(p)),
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']);
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>${args.map(arg => '<string>' + xml(arg) + '</string>').join('')}</array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml([...paths].join(':'))}</string></dict>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`;
  mkdirSync(folder, { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, plist, { flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
  } finally { rmSync(temp, { force: true }); }
}
