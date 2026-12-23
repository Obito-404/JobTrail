import { saveSetting, transaction } from '../core.mjs';
import { listPipeline } from '../progress.mjs';
import { recordSync } from '../repair.mjs';
import { runContext } from '../scheduler/authorization.mjs';
import { readState } from '../scheduler/state.mjs';
import { runPrompt } from '../scheduler/queue.mjs';
import { store } from '../scheduler/store.mjs';
import { pendingReviews } from './review.mjs';
import { recordActivity } from '../scheduler/activity.mjs';

const auditAfter = 2 * 60 * 60_000;

// Only skip a full read after a successful, account-bound baseline. Local work
// can become due without any visible change on the platform.
export function needsAttention(db, platform, account, plan, now) {
  if (db.prepare("SELECT 1 FROM actions WHERE platform=? AND account=? AND status='pending' LIMIT 1").get(platform,account)) return true;
  const {mode, progress} = plan.config;
  const review = mode === 'review';
  if (!review && !progress.reply && !progress.followup) return false;
  const drafted = pendingReviews(db,plan,now).filter(item=>item.platform === platform);
  return listPipeline(db,platform,account,[],{includeUnlinked:true}).some(row=>{
    const operation = row.needsReply && (review || progress.reply) ? 'reply:'
      : row.followupReady && (review || progress.followup) ? 'follow-up:' : null;
    if (!operation) return false;
    return !drafted.some(item=>item.threadId === row.threadId && item.operation === operation + row.latestMessageId);
  });
}

export async function prepareRun(directory, work, clock, signal, inspect) {
  if (!inspect) return work;
  const read = fn=>store(directory,false,fn);
  const event=(platform,code)=>store(directory,true,db=>recordActivity(db,work.id,code,platform,{},clock()));
  const {run,plan,profile} = read(db=>runContext(db,work.id,clock()));
  if (run.tasks.includes('jobs') || run.attempt || run.reviewId) return work;
  const remaining = [];
  const checkpoints = {};
  const previous = read(db=>readState(db).checkpoints ?? {});
  for (const platform of run.selected) {
    if (signal.aborted) return null;
    const account = profile.activeAccounts.find(a=>a.platform===platform);
    const last = previous[platform];
    if (!account || read(db=>needsAttention(db,platform,account.account,plan,clock()))) {
      event(platform,'attention');
      remaining.push(platform);
      continue;
    }
    let observation;
    event(platform,'probe');
    try { observation = await inspect(platform,account,plan.config.progress.interviews,signal,{directory,runId:work.id}); }
    catch { observation = {status:'failed'}; }
    if (signal.aborted) return null;
    const now = clock();
    let status = observation.status;
    if (status==='user') throw new Error('用户正在接管浏览器');
    if (status==='observed' && observation.signature) {
      const unchanged = last?.signature===observation.signature && last.revision===plan.revision &&
        +now-Date.parse(last.checkedAt)<auditAfter;
      if (!unchanged) checkpoints[platform] = { signature:observation.signature, checkedAt:now.toISOString(), revision:plan.revision };
      status = unchanged ? 'complete':'unknown';
    }
    if (!['complete','blocked','login','limited','failed','budget'].includes(status)) {
      event(platform,'inspect');
      remaining.push(platform);
      continue;
    }
    store(directory,true,db=>{
      runContext(db,work.id,clock());
      if (status==='complete') recordActivity(db,work.id,'unchanged',platform,{},now);
      for (const scope of run.scopes) recordSync(db,{platform,account:account.account,scope,
        checkedAt:now.toISOString(),status,note:status==='complete'?'已检查列表，未发现变化':'本轮平台检查已停止'},work.id);
    });
  }
  return store(directory,true,db=>transaction(db,()=>{
    const current = runContext(db,work.id,clock());
    const state = readState(db);
    const delegated = remaining.filter(id=>current.scope.platforms.includes(id));
    Object.assign(state.runs[0], { delegated, checkpoints, quickChecks:run.selected.length-delegated.length });
    saveSetting(db,'automationState',state);
    return delegated.length ? runPrompt(current.profile,plan,run,delegated) : null;
  }));
}
