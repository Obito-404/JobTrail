import { spawn } from 'node:child_process';
import { findTool, loginHandler } from '../os/index.mjs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setting, saveSetting } from '../core.mjs';
import { readPlan } from './state.mjs';
import { store } from './store.mjs';

export const workerFile = fileURLToPath(new URL('./worker.mjs', import.meta.url));
export function alive(lease) {
  if (!lease?.pid || Date.now()-lease.time > 45_000) return false;
  try { process.kill(lease.pid, 0); return true; } catch { return false; }
}

export function workerStatus(directory) {
  return store(directory, false, db => {
    const lease = setting(db,'workerLease',null);
    return { online:alive(lease), heartbeat:lease?.time ?? null, error:setting(db,'workerError',null) };
  });
}

export function launchWorker(directory, login = false) {
  const config = store(directory,false,db=>readPlan(db)?.config);
  if (!config?.enabled || (login && !config.startAtLogin) || workerStatus(directory).online) return;
  const child = spawn(process.execPath,['--disable-warning=ExperimentalWarning',workerFile,resolve(directory)],
    { detached:true, stdio:'ignore', windowsHide:true });
  child.once('error',()=>store(directory,true,db=>saveSetting(db,'workerError','后台进程启动失败，请重新打开看板')));
  child.unref();
}

// Only change this data directory's sign-in entry upon explicit plan updates.
export function configureLogin(directory) {
  if (!loginHandler) return;
  const settingName = 'loginLauncher';
  const { enabled, installed } = store(directory, false, db => {
    const { config } = readPlan(db) ?? {};
    return { enabled: Boolean(config?.enabled && config.startAtLogin), installed: setting(db, settingName, false) };
  });
  if (!enabled && !installed) return;
  const path = resolve(directory);
  const id = createHash('sha256').update(process.platform === 'win32' ? path.toLowerCase() : path).digest('hex').slice(0,12);
  try {
    // Re-save paths when the installation or Node version has moved.
    const tools = enabled && process.platform === 'darwin' ? [findTool('codex'), findTool('ego-browser')] : [];
    loginHandler({ id, directory: path, worker: workerFile, enabled, tools });
    store(directory,true,db=>saveSetting(db,settingName,enabled));
  } catch { throw new Error('计划已保存，系统登录启动项更新失败，请检查权限和安装路径后重试'); }
}
