import { assertActiveAccount } from './profile.mjs';
import { holdPlatform } from './scheduler/limits.mjs';
import { choice, nonnegativeInteger, platformId, requiredString, saveSetting, setting, timestamp, transaction } from './core.mjs';
import { publicJobUrl } from './job-links.mjs';
import { listJobs } from './listings.mjs';
import { listPipeline } from './progress.mjs';
import { dailyJobDetails } from './round-reports.mjs';
import { historicalRecheck } from './review-reasons.mjs';
import { recordRunSync } from './automation.mjs';

export const jobKey = (platform, id) => JSON.stringify([platform, id]);

export function repairQueue(jobs, pipeline, options = {}) {
  const limit = nonnegativeInteger(options.limit ?? 10, '补录上限');
  const byId = new Map(jobs.map(job => [jobKey(job.platform, job.id), job]));
  const planned = new Map();
  let withoutLink = 0;
  let missingDetail = 0;
  for (const entry of pipeline) {
    const id = entry.jobId;
    const key = jobKey(entry.platform, id);
    const job = byId.get(key);
    if (job?.description || job?.availability?.status === 'closed') continue;
    missingDetail++;
    const url = publicJobUrl(entry.jobUrl, entry.platform, id) ?? publicJobUrl(job?.url, entry.platform, id);
    if (!id || !url) { withoutLink++; continue; }
    planned.set(key, { platform: entry.platform, id, url, company: entry.company, title: entry.title, reason: 'detail' });
  }
  for (const job of jobs) {
    const key = jobKey(job.platform, job.id);
    if (planned.has(key) || job.availability?.status === 'closed') continue;
    const url = publicJobUrl(job.url, job.platform, job.id);
    const missingPoints = job.platform !== 'liepin' && !job.workplaceCoordinates?.length;
    if (!url) continue;
    const reason = !job.description ? 'detail' : !job.address?.length ? 'address'
      : missingPoints ? 'coordinates' : options.refresh ? 'refresh' : null;
    if (reason) planned.set(key, { platform: job.platform, id: job.id, url, title: job.title,
      company: job.company, address: job.address, location: job.location, reason });
  }
  const tried = row => options.attempts?.[jobKey(row.platform, row.id)]?.checkedAt ?? '';
  const items = [...planned.values()].sort((a,b) => tried(a).localeCompare(tried(b)));
  return { missingDetail, withoutLink, available: planned.size, items: items.slice(0, limit) };
}

export function repairPlan(db, platform, account, input = {}) {
  const jobs = listJobs(db, platform, {}, []);
  const pipeline = listPipeline(db, platform, account, []);
  const options = { ...input, attempts: setting(db, 'repairAttempts', {}) };
  if (input.reason !== 'schedule') return repairQueue(jobs, pipeline, options);

  const limit = nonnegativeInteger(input.limit ?? 10, '补录上限');
  const tracked = new Set(pipeline.filter(row => row.jobId).map(row => jobKey(row.platform, row.jobId)));
  const latest = new Map(dailyJobDetails(db).search.map(row => [jobKey(row.platform, row.id), row]));
  const candidates = jobs.filter(job => {
    const key = jobKey(job.platform, job.id);
    const row = latest.get(key);
    const earlierModelExclusion = row?.assessment.status === 'excluded' &&
      (row.matchAssessment?.status === 'excluded' || (row.assessment.reason && !row.screenReasons?.includes(row.assessment.reason)));
    const recheck = historicalRecheck(row);
    const canRecheck = Boolean(recheck);
    return job.screen.status === 'review' && job.screen.reasons.includes('作息待核实') && !tracked.has(key)
      && row?.assessment.status !== 'already' && (!earlierModelExclusion || canRecheck)
      && (job.matchStale || job.match?.level !== 'low');
  });
  const items = candidates.flatMap(job => {
    const url = publicJobUrl(job.url, job.platform, job.id);
    return url ? [{ platform: job.platform, id: job.id, url, title: job.title, company: job.company,
      reason: 'schedule', missingDetail: !job.description, onlySchedule: job.screen.reasons.length === 1 }] : [];
  });
  const tried = row => options.attempts[jobKey(row.platform, row.id)]?.checkedAt ?? '';
  items.sort((a, b) => tried(a).localeCompare(tried(b)) || Number(b.onlySchedule) - Number(a.onlySchedule)
    || Number(b.missingDetail) - Number(a.missingDetail));
  return { missingDetail: candidates.filter(job => !job.description).length, withoutLink: candidates.length - items.length,
    available: items.length, items: items.slice(0, limit) };
}

export function recordSync(db, input, runId) {
  const platform = platformId(input.platform);
  const scope = choice(input.scope, ['jobs', 'messages', 'history', 'repair', 'interviews'], '同步范围');
  const account = requiredString(input.account, '平台账号');
  const status = choice(input.status, ['complete','partial','blocked','login','limited','budget','failed'], '同步结果');
  const checkedAt = timestamp(input.checkedAt, '同步时间');
  const info = { platform, scope, account, checkedAt, status, note: requiredString(input.note, '本次核对范围') };
  if (status==='limited' && input.retryAfterSeconds!=null) {
    info.retryAfterSeconds=nonnegativeInteger(input.retryAfterSeconds,'平台要求的等待秒数');
  }
  return transaction(db, () => {
    const syncs = setting(db, 'lastSyncs', []);
    const index = syncs.findIndex(x => x.platform === platform && x.account === account && x.scope === scope);
    const previous = syncs[index];
    if (runId && ['blocked','login','limited'].includes(status)) recordRunSync(db,runId,info);
    if (previous?.checkedAt > checkedAt) return previous;
    if (!runId && ['blocked','login','limited'].includes(status)) {
      assertActiveAccount(db,platform,account);
      holdPlatform(db,platform,status,new Date(),info.retryAfterSeconds);
    }
    if (runId && !['blocked','login','limited'].includes(status)) recordRunSync(db, runId, info);
    info.lastCompleteAt = status === 'complete' ? checkedAt : previous?.lastCompleteAt ?? null;
    if (previous) syncs[index] = info;
    else syncs.push(info);
    saveSetting(db, 'lastSyncs', syncs);
    return info;
  });
}
