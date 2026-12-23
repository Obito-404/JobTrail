import { spawn, execFileSync } from 'node:child_process';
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

export function launchWorker(directory) {
  if (!store(directory,false,db=>readPlan(db)?.config.enabled) || workerStatus(directory).online) return;
  const child = spawn(process.execPath,['--disable-warning=ExperimentalWarning',workerFile,resolve(directory)],
    { detached:true, stdio:'ignore', windowsHide:true });
  child.once('error',()=>store(directory,true,db=>saveSetting(db,'workerError','后台进程启动失败，请重新打开看板')));
  child.unref();
}

// Only a user-requested transition changes this installation's Windows sign-in entry.
export function configureLogin(directory) {
  if (process.platform !== 'win32') return;
  const settingName = 'loginLauncher';
  const active = store(directory,false,db=>{
    const plan = readPlan(db);
    return { requested:Boolean(plan?.config.enabled && plan.config.startAtLogin), installed:setting(db,settingName,false) };
  });
  if (active.requested===active.installed) return;
  const name = 'JobTrail-' + createHash('sha256').update(resolve(directory).toLowerCase()).digest('hex').slice(0,12);
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
  const line = [process.execPath, workerFile, resolve(directory)].map(s=>'"'+s+'"').join(' ')+' --launch';
  try {
    if (active.requested && line.length > 260) throw new Error();
    execFileSync('reg.exe', active.requested
      ? ['add',key,'/v',name,'/t','REG_SZ','/d',line,'/f']
      : ['delete',key,'/v',name,'/f'], {windowsHide:true,stdio:'ignore',timeout:5000});
    store(directory,true,db=>saveSetting(db,settingName,active.requested));
  } catch { throw new Error('计划已保存，Windows 登录启动项更新失败，请检查后重试'); }
}
