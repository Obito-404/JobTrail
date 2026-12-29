import { currentApplicationCheck, listJobs, savedMatchAssessment } from './listings.mjs';
import { effectivePrefs, activeAccounts, currentResumeRow } from './profile.mjs';
import { listPipeline } from './progress.mjs';
import { listActions } from './history.mjs';
import { dailyJobDetails } from './round-reports.mjs';
import { latestSearchObservations } from './search-observations.mjs';
import { interviewEnded, interviewLabels } from './interviews.mjs';
import { publicJobUrl } from './job-links.mjs';

const jobKey = (platform, id) => JSON.stringify([platform, id]);
const endings = { rejected: '对方拒绝', archived: '主动归档', unanswered: '长期未回复' };
const step = (group, phase, label) => ({ group, phase, label });

// Only an existing, active conversation can use the verified-unsent path.
export function canApplyAfterChat(row, evidence) {
  return typeof evidence === 'string' && !!evidence.trim() && !!row.threadId &&
    (row.contacted || row.hasConversation) && !row.applied && !row.resumeSent &&
    !row.interview && !row.pendingMessage && !row.stopped && !row.ambiguousThread &&
    ['waiting','talking','unknown'].includes(row.currentStage);
}

// Delivery evidence stays valid when the resume, filters or listing change.
export function recordLifecycle(row, pending = false) {
  const stage = row.currentStage;
  if (row.clarifying) return step('records', 'clarify', '待澄清');
  if (endings[stage]) return step('ended', stage, endings[stage]);
  if (interviewEnded(stage)) return step('ended', stage, interviewLabels[stage]);
  if (stage === 'interview' || row.interview) {
    return step('interviews', stage, interviewLabels[stage] ?? '面试邀约');
  }
  if (pending) return step('records', 'pending', '提交待确认');
  if (!row.applied && !row.resumeSent) return null;
  if (row.needsReply) return step('records', 'reply', '待我回复');
  if (row.followupReady) return step('records', 'follow', '可跟进');
  if (stage === 'talking') return step('records', 'talking', '沟通中');
  if (stage === 'waiting') return step('records', 'sent', '等 HR 回复');
  return step('records', 'unknown', '进展待查');
}

function opportunity(job, row, application, prefs, { decision, ready, already }) {
  if (job.availability?.status === 'closed') return step('ended', 'closed', '岗位下架');
  if (job.screen.companyMode === 'blocked') return step('ended', 'blocked', '已跳过公司');
  if (decision.status === 'excluded') return { ...step('ended', 'excluded', '条件不符'), reason:decision.reason };
  if (row?.pendingMessage || row?.ambiguousThread) {
    return step('jobs', 'verify', '先核对发送记录');
  }
  if (decision.reviewCategories.includes('投递状态')) {
    // A review flag from a search is not a pending action. Keep it as a
    // sending restriction, but respect a current exclusion in the pool.
    const match = savedMatchAssessment(job);
    if (match?.status === 'excluded') {
      return { ...step('ended', 'excluded', '条件不符'), reason:match.reason };
    }
    return step('jobs', 'verify', '先核对发送记录');
  }
  if (row?.contacted || row?.lastInboundAt || row?.hasConversation || application?.status === 'contactOnly') {
    return step('jobs', 'chat', row?.needsReply ? 'HR 来信待回复' : '已开聊，简历待确认');
  }
  if (row || application?.status === 'already' || already ||
      /继续聊|沟通中|继续沟通/.test(job.availability?.evidence ?? '')) {
    return step('jobs', 'verify', '先核对历史记录');
  }
  if (ready && prefs.platforms.includes(job.platform)) {
    return step('jobs', 'ready', '可投递');
  }
  if (!job.description?.trim()) return step('jobs','assess','缺岗位详情');
  if (job.matchStale) return step('jobs','assess','重新评估');
  if (job.match?.level === 'review' || !decision.allowed) return step('jobs','assess','待核实');
  return step('jobs','assess','待评估');
}

export function listCurrentJobs(db, platform, override, ids, favorites = false) {
  let jobs = listJobs(db, platform, override, ids);
  if (favorites) jobs = jobs.filter(job => job.favoriteAt).sort((a,b) => b.favoriteAt.localeCompare(a.favoriteAt));
  if (!jobs.length) return jobs;
  const prefs = effectivePrefs(db, override);
  const resumeId = currentResumeRow(db)?.id;
  const latest = latestSearchObservations(db, jobs, activeAccounts(db));
  return jobs.map(job => {
    const search = latest.get(jobKey(job.platform, job.id));
    if (!search) return job;
    return { ...job, applicationCheck:currentApplicationCheck(job, search, prefs, resumeId).decision };
  });
}

// Use native job IDs. Company names can be abbreviated or absent in old receipts.
export function buildLifecycle({ jobs, pipeline, actions, resumeId }, details, prefs, accounts) {
  const current = new Map(accounts.map(item => [item.platform, item.account]));
  const byJob = new Map();
  const pending = new Set();
  const pendingForAccount = new Set();
  for (const { body, status } of actions) {
    if (status !== 'pending' || !['apply', 'resume_sent', 'contact'].includes(body.kind)) continue;
    const id = body.kind === 'apply' ? body.target : body.jobId;
    if (!id) continue;
    pendingForAccount.add(JSON.stringify([body.platform,body.account,id]));
    if (!current.has(body.platform) || current.get(body.platform) === body.account) pending.add(jobKey(body.platform, id));
  }
  const byRecord = new Map();
  for (const row of pipeline) {
    const key = jobKey(row.platform, row.jobId);
    const state = recordLifecycle(row, pendingForAccount.has(JSON.stringify([row.platform,row.account,row.jobId])));
    byRecord.set(row, state);
    if (!row.jobId || (current.has(row.platform) && current.get(row.platform) !== row.account)) continue;
    const previous = byJob.get(key);
    if (!previous || row.account === current.get(row.platform)) byJob.set(key, row);
  }
  const applications = new Map(details.apply.map(row => [jobKey(row.platform, row.id), row]));
  const byListing = new Map();
  for (const job of jobs) {
    const key = jobKey(job.platform, job.id);
    const row = byJob.get(key);
    const application = applications.get(key);
    let state = byRecord.get(row);
    if (!state && (pending.has(key) || application?.status === 'pending')) {
      state = step('records', 'pending', '提交待确认');
    }
    if (!state && ['applied', 'resumeSent'].includes(application?.status)) {
      state = step('records', 'unknown', '进展待查');
    }
    const search = details.latestSearch.get(key);
    const check = state ? null : currentApplicationCheck(job, search, prefs, resumeId);
    state ??= opportunity(job, row, application, prefs, check);
    if (state.group === 'jobs') {
      state.assessment = check.decision.status;
      if (check.already) state.reason = search.assessment.reason;
      else if (check.model?.status === 'review') state.reason = check.model.reason;
    }
    byListing.set(key, { state, row, check });
    if (row) byRecord.set(row, state);
  }
  return { byListing, byRecord };
}

// Evaluating a job can remove it from the pool. Use a stable key instead
// of advancing an offset into the shrinking assessment list.
function compareCandidate(a,b) {
  return Number(b.hasDetail)-Number(a.hasDetail) ||
    (a.platform<b.platform ? -1 : a.platform>b.platform ? 1 : 0) ||
    (a.id<b.id ? -1 : a.id>b.id ? 1 : 0);
}

// A chat tied to a saved listing already counts as tracked. Keep completely
// unlinked messages in the inbox, outside the opportunity and conversion counts.
export function jobSources(db, override = {}) {
  const jobs = listJobs(db,null,override,[]);
  const byId = new Map(jobs.map(job => [jobKey(job.platform,job.id),job]));
  const allThreads = listPipeline(db,null,null,[],{override,includeUnlinked:true});
  const pipeline = allThreads.filter(row=>!row.messageOnly || byId.has(jobKey(row.platform,row.jobId)));
  return {jobs,byId,allThreads,pipeline,prefs:effectivePrefs(db,override),accounts:activeAccounts(db),
    actions:listActions(db,null,null,[]),resumeId:currentResumeRow(db)?.id};
}

export function listOpportunities(db, platforms, input = {}) {
  const { limit = 20, offset = 0, phase, override = {}, all = false } = input;
  if (typeof all !== 'boolean') throw new Error('all 须为布尔值');
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(offset) || offset < 0) {
    throw new Error('limit 应为正整数，offset 应为非负整数');
  }
  const order = ['ready', 'chat', 'verify', 'assess'];
  if (phase && !order.includes(phase)) throw new Error('请选择 ready、chat、verify 或 assess');
  const paging = Object.hasOwn(input,'after');
  const {after}=input;
  if (paging && (phase!=='assess' || all || offset || (after!==null &&
      (typeof after?.hasDetail!=='boolean' || typeof after.platform!=='string' || typeof after.id!=='string')))) {
    throw new Error('按批复核请用 phase=assess 和上次返回的 nextAfter，首次传 after:null');
  }
  const sources = jobSources(db,override);
  const {jobs,prefs,accounts} = sources;
  const selected = platforms.length ? platforms : prefs.platforms;
  const { byListing } = buildLifecycle(sources, dailyJobDetails(db, sources, accounts), prefs, accounts);
  const counts = { ready:0, chat:0, verify:0, assess:0 };
  const rows = [];
  for (const job of jobs) {
    if (!selected.includes(job.platform)) continue;
    const { state, check } = byListing.get(jobKey(job.platform, job.id));
    if (state.group !== 'jobs') continue;
    counts[state.phase]++;
    if (phase && state.phase !== phase) continue;
    rows.push({ platform:job.platform, id:job.id, company:job.company, title:job.title,
      url:publicJobUrl(job.url,job.platform,job.id), phase:state.phase, label:state.label,
      hasDetail:check.hasDetail, reviewCategories:check.decision.reviewCategories,
      reasons:[...new Set([...job.screen.reasons, state.reason, check.decision.reason].filter(Boolean))],
      needsMatch:state.phase==='assess' && (!check.hasDetail || job.matchStale || !job.match || job.match.level==='review') });
  }
  if (paging) {
    const remaining=rows.filter(row=>!after || compareCandidate(row,after)>0).sort(compareCandidate);
    const page=remaining.slice(0,limit);
    const last=page.at(-1);
    const nextAfter=remaining.length>limit ? {platform:last.platform,id:last.id,hasDetail:last.hasDetail} : null;
    return {counts,total:rows.length,rows:page,nextAfter};
  }
  rows.sort((a,b) => order.indexOf(a.phase) - order.indexOf(b.phase) || Number(!!b.url) - Number(!!a.url));
  return { counts, total:rows.length, rows:all ? rows : rows.slice(offset, offset + limit) };
}
