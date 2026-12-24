import { spawn } from 'node:child_process';
import { openUrl } from '../.agents/skills/jobtrail/scripts/os/index.mjs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dataDirectory, readSnapshot, refreshPage } from './snapshot.mjs';
import { dashboardPort, dashboardIdentity, databaseIdentity } from './serve.mjs';

const { values } = parseArgs({ options: {
  open: { type: 'boolean' }, summary: { type: 'boolean' },
  'data-dir': { type: 'string' }, port: { type: 'string' },
} });

const directory = dataDirectory(values['data-dir']);
let port = values.port === undefined ? dashboardPort : Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid dashboard port.');
const address = () => 'http://127.0.0.1:' + port + '/';

let secondary = false;
async function existing() {
  try {
    const response = await fetch(address() + 'api/health', { signal: AbortSignal.timeout(600) });
    if (!response.ok) return false;
    const info = await response.json();
    if (info.app !== 'jobtrail-dashboard') return false;
    if (info.database !== databaseIdentity(directory)) return 'other';
    if (info.dashboard === dashboardIdentity) return 'ready';
    secondary = true;
    return 'other';
  } catch {
    return false;
  }
}

let state = await existing();
// Separate installations can share the same database while serving different UI versions.
while (state === 'other' && values.port === undefined && port < dashboardPort + 10) {
  port++;
  state = await existing();
}
if (state === 'other') throw new Error('端口 ' + port + ' 已由其他 JobTrail 看板使用。');
if (!state) {
  const processArgs = [
    '--disable-warning=ExperimentalWarning', fileURLToPath(new URL('./serve.mjs', import.meta.url)),
    '--port', String(port), '--data-dir', directory, ...(secondary ? ['--secondary'] : []),
  ];
  const server = spawn(process.execPath, processArgs, { detached: true, stdio: 'ignore', windowsHide: true });
  server.unref();
  let ready = false;
  for (let attempt = 0; attempt < 24; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 150));
    if (await existing() === 'ready') {
      ready = true;
      break;
    }
    if (server.exitCode !== null) break;
  }
  if (!ready) throw new Error('本地看板未能启动。请检查端口 ' + port + ' 是否可用。');
}

const url = address();
const snapshot = readSnapshot(directory);
refreshPage(snapshot);
if (values.open) openUrl(url);
if (values.summary) {
  process.stdout.write(JSON.stringify({
    url, generatedAt: snapshot.generatedAt, platforms: snapshot.platformStats, summary: snapshot.summary,
  }, null, 2) + '\n');
} else {
  process.stdout.write(url + '\n');
}
