import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { saveSetting, setting, transaction } from '../core.mjs';
import { readPlan, readState } from './state.mjs';
import { store } from './store.mjs';
import { alive, launchWorker } from './launcher.mjs';
import { runDue } from './runner.mjs';
import { finishRun } from './queue.mjs';
import { inspectPlatform } from '../platforms/probe.mjs';

export function startWorker(directory, { execute, inspect=inspectPlatform, interval=5000, login=false } = {}) {
  if (login && !store(directory, false, db => readPlan(db)?.config.startAtLogin)) return null;
  const owner = randomUUID();
  const signal = new AbortController();
  const acquired = store(directory,true,db => transaction(db,()=>{
    const config = readPlan(db)?.config;
    if (!config?.enabled || (login && !config.startAtLogin) || alive(setting(db,'workerLease',null))) return false;
    saveSetting(db,'workerLease',{owner,pid:process.pid,time:Date.now()});
    saveSetting(db,'workerError',null);
    return true;
  }));
  if (!acquired) return null;
  const previous = store(directory,false,db=>readState(db).runs[0]);
  if (previous?.status==='running') {
    store(directory,true,db=>finishRun(db,previous.id,'interrupted'));
  }
  let running = false;
  function stop() {
    clearInterval(timer);
    signal.abort();
    store(directory,true,db=>transaction(db,()=>{
      if (setting(db,'workerLease',null)?.owner===owner) saveSetting(db,'workerLease',null);
    }));
  }
  async function tick() {
    try {
      const keep = store(directory,true,db=>transaction(db,()=>{
        const lease = setting(db,'workerLease',null);
        if (lease?.owner!==owner || !readPlan(db)?.config.enabled) return false;
        if (Date.now()-lease.time >= 10_000) saveSetting(db,'workerLease',{...lease,time:Date.now()});
        return true;
      }));
      if (!keep) return stop();
      if (running) return;
      running = true;
      try {
        const run = await runDue(directory,execute,undefined,signal.signal,inspect);
        if (run) store(directory,true,db=>saveSetting(db,'workerError',null));
      }
      finally { running = false; }
    } catch {
      try { store(directory,true,db=>saveSetting(db,'workerError','后台运行异常，将自动重试')); } catch {}
    }
  }
  const timer = setInterval(tick, interval);
  tick();
  return stop;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url && process.argv[2]) {
  const directory = resolve(process.argv[2]);
  const stop = process.argv[3] === '--launch' ? launchWorker(directory, true)
    : startWorker(directory, { login: process.argv[3] === '--login' });
  if (stop) for (const event of ['SIGTERM','SIGINT']) process.once(event,stop);
}
