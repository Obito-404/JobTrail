import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dataDirectory, readSnapshot, refreshPage } from './snapshot.mjs';
import { dashboardPort, databaseIdentity } from './serve.mjs';

const { values } = parseArgs({ options: {
  open: { type: 'boolean' }, summary: { type: 'boolean' },
  'data-dir': { type: 'string' }, port: { type: 'string' },
} });

const directory = dataDirectory(values['data-dir']);
const port = values.port === undefined ? dashboardPort : Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid dashboard port.');
const url = 'http://127.0.0.1:' + port + '/';

async function existing() {
  try {
    const response = await fetch(url + 'api/health', { signal: AbortSignal.timeout(600) });
    if (!response.ok) return false;
    const info = await response.json();
    return info.app === 'jobtrail-dashboard' && info.database === databaseIdentity(directory);
  } catch {
    return false;
  }
}

if (!await existing()) {
  const processArgs = [
    '--disable-warning=ExperimentalWarning', fileURLToPath(new URL('./serve.mjs', import.meta.url)),
    '--port', String(port), '--data-dir', directory,
  ];
  const server = spawn(process.execPath, processArgs, { detached: true, stdio: 'ignore', windowsHide: true });
  server.unref();
  let ready = false;
  for (let attempt = 0; attempt < 24; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 150));
    if (await existing()) {
      ready = true;
      break;
    }
    if (server.exitCode !== null) break;
  }
  if (!ready) throw new Error('本地看板未能启动。请检查端口 ' + port + ' 是否可用。');
}

const snapshot = readSnapshot(directory);
refreshPage(snapshot);
if (values.open && process.platform === 'win32') {
  const browser = spawn('explorer.exe', [url], { stdio: 'ignore', windowsHide: true });
  browser.unref();
}
if (values.summary) {
  process.stdout.write(JSON.stringify({
    url, generatedAt: snapshot.generatedAt, platforms: snapshot.platformStats, summary: snapshot.summary,
  }, null, 2) + '\n');
} else {
  process.stdout.write(url + '\n');
}
