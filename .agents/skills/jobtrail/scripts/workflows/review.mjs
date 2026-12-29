import { writeDraft } from '../drafts.mjs';
import { randomUUID } from 'node:crypto';
import { choice, now, requiredString, saveSetting, setting, transaction } from '../core.mjs';
import { accountLimit, checkApplicationScope } from '../application-scope.mjs';
import { locationContext } from '../locations.mjs';
import { readProfile } from '../profile.mjs';
import { checkOutbound } from '../outbound.mjs';
import { currentApplicationCheck, listJobs } from '../listings.mjs';
import { latestSearchObservation } from '../round-reports.mjs';
import { listPipeline } from '../progress.mjs';
import { pendingForJob } from '../history.mjs';
import { canApplyAfterChat } from '../lifecycle.mjs';
import { readPlan, readState } from '../scheduler/state.mjs';
import { recordActivity } from '../scheduler/activity.mjs';

export const jobDecision = kind => ['apply','greet'].includes(kind);
const reviewKey = 'automationReviews';
const key = r => JSON.stringify([r.platform,r.kind,r.jobId,r.threadId,r.operation]);

// Do not persist contact text in run logs. Review items are account- and plan-bound.
export function pendingReviews(db,plan,now=new Date()) {
  if (!plan?.config.enabled || plan.config.mode!=='review') return [];
  return setting(db,reviewKey,[]).filter(r=>r.revision===plan.revision && Date.parse(r.expires)>+now);
}

function target(db,plan,item) {
  const {platform,jobId,threadId,kind} = item;
  const profile = readProfile(db);
  const account = plan.accounts[platform];
  if (!account || !profile.activeAccounts.some(a=>a.platform===platform && a.account===account)
      || !profile.preferences.platforms.includes(platform)) throw new Error('平台或账号已变化');
  const resumeId = profile.resumes[0]?.id ?? null;
  const isJob = jobDecision(kind);
  const job = jobId && listJobs(db,platform,{},[jobId])[0];
  const rows = listPipeline(db,platform,account,jobId?[jobId]:[],{thread:isJob ? undefined : threadId,includeUnlinked:true});
  let operation = '';
  if (isJob) {
    const afterChat = kind==='apply' && rows.length===1 && canApplyAfterChat(rows[0],item.unsentEvidence);
    const check = job && currentApplicationCheck(job,latestSearchObservation(db,job,account),
      profile.preferences,resumeId,{verifiedUnsent:afterChat});
    if (check?.already || check?.decision.reviewCategories.includes('投递状态') || pendingForJob(db,platform,account,jobId)) {
      throw new Error('已有处理记录或投递状态待核实，请重新核对发送记录');
    }
    if (!check?.ready || !resumeId || rows.some(r=>r.pendingApplication || r.pendingMessage || r.ambiguousThread) ||
        (kind==='greet' && platform!=='boss') || (item.unsentEvidence && !afterChat) ||
        (!afterChat && rows.some(r=>r.applied || r.resumeSent || r.contacted || r.hasConversation || r.stage || r.interview))) {
      throw new Error('岗位不再适合投递，请重新核对');
    }
    const limit=accountLimit(profile,platform,account);
    if (limit) checkApplicationScope(db,limit,job,check.model,profile.preferences,locationContext(db),{
      account,day:now().localDay
    });
    if (afterChat) {
      operation = JSON.stringify([rows[0].threadId,rows[0].latestMessageId,rows[0].stage]);
    }
  } else {
    const row = rows[0];
    if (rows.length!==1 || !row.latestMessageId || !(kind==='reply' ? row.needsReply : row.followupReady)) {
      throw new Error('该会话已变化或不适合发送');
    }
    operation = (kind==='reply'?'reply:':'follow-up:')+row.latestMessageId;
  }
  return {resumeId,operation,company:job?.company || rows[0]?.company || rows[0]?.recruiter || '未关联会话',
    title:job?.title || rows[0]?.title || '', match:job?.match?.basis ?? null};
}

export function saveReview(db, input, runId) {
  return transaction(db,()=>{
    const plan = readPlan(db);
    const run = readState(db).runs[0];
    const kind = choice(input.kind,['apply','reply','followup','greet'],'待确认类型');
    const platform = requiredString(input.platform,'平台');
    if (!runId || !plan?.config.enabled || plan.config.mode!=='review' || run?.id!==runId || run.reviewId ||
        run.status!=='running' || run.revision!==plan.revision || !(run.delegated??run.selected).includes(platform)
        || !run.tasks.includes(jobDecision(kind)?'jobs':'progress') || input.account!==plan.accounts[platform]) {
      throw new Error('只能为本轮确认模式保存候选');
    }
    const item = { id:randomUUID(), revision:plan.revision, kind, platform, jobId:input.jobId??null,
      threadId:jobDecision(kind)?null:requiredString(input.threadId,'会话 ID'),
      text:kind==='apply'?'':requiredString(input.text,'待确认文案'),
      reason:requiredString(input.reason,'建议理由'), expires:new Date(Date.now()+86_400_000).toISOString() };
    if (item.text.length>1500 || item.reason.length>500) throw new Error('请精简文案和建议理由');
    if (kind==='apply' && input.unsentEvidence != null) item.unsentEvidence=requiredString(input.unsentEvidence,'尚未投递的依据');
    Object.assign(item,target(db,plan,item));
    if (!jobDecision(kind)) writeDraft(db,{...item,account:input.account},'半自动待确认，发送前须重新核对');
    const items = pendingReviews(db,plan);
    const old = items.find(r=>key(r)===key(item));
    if (old?.approved || old?.dismissed) return {id:old.id,ignored:true};
    saveSetting(db,reviewKey,[...items.filter(r=>key(r)!==key(item)),item]);
    recordActivity(db,runId,'review',platform,{action:kind});
    return {id:item.id};
  });
}

export function validateReview(db,plan,item) {
  const current = target(db,plan,item);
  if (Object.keys(current).some(k=>current[k]!==item[k])) throw new Error('简历、岗位或会话已更新，请重新核对');
}

export function decideReview(db, input) {
  return transaction(db,()=>{
    const plan=readPlan(db);
    const items=pendingReviews(db,plan);
    const item=items.find(r=>r.id===input.id && !r.approved && !r.dismissed);
    if (!item || input.revision!==plan.revision) throw new Error('待办已变化，请刷新');
    if (choice(input.decision,['approve','dismiss'],'决定')==='approve') {
      checkOutbound(db);
      validateReview(db,plan,item);
      item.approved = true;
      item.expires = new Date(Date.now()+15*60_000).toISOString();
    } else {
      item.dismissed = true;
      if (!jobDecision(item.kind)) writeDraft(db,{...item,account:plan.accounts[item.platform]},'用户已跳过此建议');
    }
    saveSetting(db,reviewKey,items);
  });
}

export function consumeReview(db,plan,id,action,kind,input) {
  const items=pendingReviews(db,plan);
  const item=items.find(r=>r.id===id && r.approved && !r.dismissed);
  if (!item || item.platform!==action.platform || item.kind!==kind || item.jobId!==(input.jobId??null)
      || (!jobDecision(kind) && (item.threadId!==input.threadId || item.operation!==action.operation))
      || (kind!=='apply' && item.text!==input.text)) throw new Error('必须与用户确认的对象和文案一致');
  validateReview(db,plan,item);
  item.dismissed=true;
  saveSetting(db,reviewKey,items);
}

export function closeReview(db,id) {
  const items=setting(db,reviewKey,[]);
  const item=items.find(r=>r.id===id);
  if (item) {
    item.dismissed=true;
    saveSetting(db,reviewKey,items);
  }
}
