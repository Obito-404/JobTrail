import { loginHandler } from '../.agents/skills/jobtrail/scripts/os/index.mjs';
import { saveIntervals } from '../.agents/skills/jobtrail/scripts/access/intervals.mjs';
import { saveOutbound } from '../.agents/skills/jobtrail/scripts/outbound.mjs';
import { automationStatus, saveAutomation } from '../.agents/skills/jobtrail/scripts/scheduler/plan.mjs';
import { store } from '../.agents/skills/jobtrail/scripts/scheduler/store.mjs';
import { codexPath } from '../.agents/skills/jobtrail/scripts/scheduler/executor.mjs';
import { runDue } from '../.agents/skills/jobtrail/scripts/scheduler/runner.mjs';
import { launchWorker, workerStatus, configureLogin } from '../.agents/skills/jobtrail/scripts/scheduler/launcher.mjs';
import { decideReview } from '../.agents/skills/jobtrail/scripts/workflows/review.mjs';
import { resumePlatform } from '../.agents/skills/jobtrail/scripts/scheduler/limits.mjs';
import { readActivity } from '../.agents/skills/jobtrail/scripts/scheduler/activity.mjs';

export { runDue };

export function activityRequest(directory,params) {
  return store(directory,false,db=>{
    db?.exec('BEGIN');
    try { return readActivity(db,{runId:params.get('run'),after:Number(params.get('after'))}); }
    finally { db?.exec('COMMIT'); }
  });
}

export function automationRequest(directory, input) {
  const info = store(directory, input !== undefined, db => {
    if (input && Object.hasOwn(input,'setOutbound')) {
      if (Object.keys(input).length!==1) throw new Error('请单独更改外发设置');
      saveOutbound(db,input.setOutbound);
    } else if (input && Object.hasOwn(input,'intervals')) {
      if (Object.keys(input).length!==1) throw new Error('请单独保存操作间隔');
      saveIntervals(db,input.intervals);
    } else if (input?.resumePlatform) resumePlatform(db,input);
    else if (input?.decision) decideReview(db,input);
    else if (input !== undefined) return saveAutomation(db,input);
    db?.exec('BEGIN');
    return automationStatus(db);
  });
  return { ...info, cliAvailable:Boolean(codexPath()), worker:workerStatus(directory), supportsLogin:Boolean(loginHandler) };
}

// Production launches an independent worker. Tests may supply a local executor
// to exercise the same claim and finish logic without starting a subprocess.
export function startAutomation(server, directory, execute, watchPlan = true) {
  if (execute) {
    server.on('plan-saved', () => runDue(directory, execute).catch(() => {}));
    return;
  }
  if (watchPlan) server.once('listening', () => {
    const check = () => {
      try { launchWorker(directory); }
      catch { console.error('无法检查自动求职后台状态，将稍后重试。'); }
    };
    check();
    const watchdog = setInterval(check,60_000);
    watchdog.unref();
    server.once('close',()=>clearInterval(watchdog));
  });
  server.on('plan-saved', input => {
    launchWorker(directory);
    if (input?.config || input?.pause) configureLogin(directory);
  });
}
