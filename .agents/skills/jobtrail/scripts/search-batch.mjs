import { platformId, requiredString, transaction } from './core.mjs';
import { listActions } from './history.mjs';
import { listJobs, screen, writeJobs } from './listings.mjs';
import { cachedAssessments } from './search-observations.mjs';
import { locationContext } from './locations.mjs';
import { assertActiveAccount, currentResumeRow, effectivePrefs } from './profile.mjs';
import { listPipeline } from './progress.mjs';
import { orderDetails } from './workflows/ranking.mjs';
import { recordActivity } from './scheduler/activity.mjs';
import { appendSearchBatch } from './workflows/search.mjs';

function previouslyHandled(db, platform, account, ids, pipeline) {
  const results = new Map();
  const wanted = new Set(ids);
  function record(id, status, reason) {
    if (id && (!results.has(id) || results.get(id).status === 'pending' && status === 'already')) {
      results.set(id, { status, reason });
    }
  }
  for (const row of pipeline) {
    if (!wanted.has(row.jobId)) continue;
    const hasProgress = row.hasConversation || row.readWithoutReply || row.interview
      || ['talking', 'interview', 'rejected'].includes(row.stage);
    const reason = row.applied ? '本地已有正式投递记录' : row.resumeSent ? '本地已有发简历记录'
      : row.contacted ? '本地已有主动开聊记录' : hasProgress ? '本地已有会话或求职进展' : null;
    if (reason) record(row.jobId, 'already', reason);
    else if (row.pendingMessage) record(row.jobId, 'pending', '此前发信结果待核实');
  }
  const reasons = { apply: '本地已有正式投递记录', resume_sent: '本地已有发简历记录',
    contact: '本地已有主动开聊记录', message: '本地已有发信记录' };
  for (const row of listActions(db, platform, account, ids)) {
    const action = row.body;
    const id = action.kind === 'apply' ? action.target : action.jobId;
    if (row.status === 'verified' && reasons[action.kind]) record(id, 'already', reasons[action.kind]);
    else if (row.status === 'pending') record(id, 'pending', '此前提交或发信结果待核实');
  }
  return results;
}

// List fields can change since the last detail read. Missing list information
// is a reason to inspect the remaining candidate, rather than use stale fields
// to dismiss it. Verified employer identity remains useful for company rules.
function screenListing(stored, observed, prefs, context) {
  const visible = { platform: stored.platform, id: stored.id, company: stored.company,
    companyProfile: stored.companyProfile };
  for (const field of ['location', 'district', 'address', 'workplaceCoordinates', 'monthlyMinCny', 'salaryLabel',
    'education', 'companySize', 'availability', 'description']) {
    if (Object.hasOwn(observed, field)) visible[field] = stored[field];
  }
  for (const field of ['workSchedule', 'workScheduleEvidence', 'doubleWeekend']) {
    if (Object.hasOwn(observed, field)) visible[field] = observed[field];
  }
  const fit = screen(visible, prefs, undefined, context);
  // Missing list fields still warrant a detail visit. They cannot reopen a
  // blocked review when a previously verified detail is reused.
  return { status: fit.status === 'excluded' ? 'excluded' : 'detail',
    initial: fit.status, reasons: fit.reasons, reason: fit.reasons[0] ?? null,
    reviewCategories: fit.reviewCategories, reviewAllowed: fit.reviewAllowed && stored.screen.applicationAllowed };
}

// One collection batch commits the list observations and their local decisions
// together. Detail updates continue to use the ordinary jobs-save command.
export function saveSearchBatch(db, input, runId) {
  if (input?.batchId != null) return appendSearchBatch(db, input, runId, writeBatch);
  const roundId = input?.roundId == null ? null : requiredString(input.roundId, '本轮统计 ID');
  return transaction(db, () => {
    if (roundId && db.prepare('SELECT 1 FROM search_sessions WHERE round_id=?').get(roundId)) {
      throw new Error('增量搜岗须提供本批 batchId');
    }
    const previous = roundId ? db.prepare("SELECT body FROM round_reports WHERE kind='search' AND round_id=?").get(roundId) : null;
    const group = previous && JSON.parse(previous.body).find(group => group.platform === input.platform);
    if (group?.account && group.account !== input.account) throw new Error('搜岗账号已变化，请另起一轮');
    return writeBatch(db,input,runId,group?.rows ?? []);
  });
}

function writeBatch(db,input,runId,priorRows) {
  const platform = platformId(input?.platform);
  const account = requiredString(input.account, '已核对的平台账号标识');
  const override = input.override ?? {};
  if (runId && input.override != null) throw new Error('自动求职只使用已保存的偏好');
  if (!override || typeof override !== 'object' || Array.isArray(override)) throw new Error('本轮条件应为对象');
  if (!Array.isArray(input.jobs)) throw new Error('提供本批搜到的岗位列表');
  const batch = input.jobs.map(job => {
    if (job?.platform != null && job.platform !== platform) throw new Error('一批岗位须来自同一平台');
    return { ...job, platform, id: requiredString(job?.id, '平台岗位 ID') };
  });
  assertActiveAccount(db, platform, account);
  const seen = new Set(priorRows.filter(row => row.record !== 'unrecorded').map(row => row.id));
  const observed = new Map();
  for (const job of batch) observed.set(job.id, { ...observed.get(job.id), ...job });
  const ids = [...observed.keys()].filter(id => !seen.has(id));
  const prefs = effectivePrefs(db, override);
  if (prefs.unknownDistance === 'exclude') prefs.unknownDistance = 'review';
  const result = writeJobs(db, batch);
  const pipeline = ids.length ? listPipeline(db,platform,account,[],{includeUnlinked:true}) : [];
  const checks = ids.length ? previouslyHandled(db, platform, account, ids, pipeline) : new Map();
  const pending = ids.filter(id => !checks.has(id));
  const jobs = pending.length ? listJobs(db, platform, override, pending) : [];
  const context = locationContext(db);
  for (const job of jobs) checks.set(job.id, screenListing(job, observed.get(job.id), prefs, context));
  const candidates = jobs.filter(job => checks.get(job.id).status === 'detail');
  const cached = cachedAssessments(db, candidates, [{platform,account}], prefs, currentResumeRow(db)?.id,
    id => checks.get(id).initial);
  const reused = [];
  for (const [id, assessment] of cached) {
    if (assessment.status === 'already') checks.set(id, assessment);
    else {
      checks.get(id).status = 'cached';
      reused.push({ platform,id,...assessment });
    }
  }
  const detailIds = ids.filter(id => checks.get(id).status === 'detail');
  const receipts = result.receipts.map(receipt => {
    const check = seen.has(receipt.id) ? { status: 'repeat', reason: '本轮已收录' } : checks.get(receipt.id);
    seen.add(receipt.id);
    return { ...receipt, account, check };
  });
  recordActivity(db,runId,'batch',platform,{receipts});
  return { ...result, receipts, ...orderDetails(detailIds,observed,pipeline,prefs.roles), reused };
}
