import { choice, nonnegativeInteger, platformId, requiredString, saveSetting, setting, timestamp, transaction } from './core.mjs';
import { publicJobUrl } from './job-links.mjs';
import { listJobs } from './listings.mjs';
import { listPipeline } from './progress.mjs';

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

export function repairPlan(db, platform, account, input) {
  return repairQueue(listJobs(db, platform, {}, []), listPipeline(db, platform, account, []), {
    ...input, attempts: setting(db, 'repairAttempts', {}),
  });
}

export function recordSync(db, input) {
  const platform = platformId(input.platform);
  const scope = choice(input.scope, ['jobs', 'messages', 'history', 'repair'], '同步范围');
  const account = requiredString(input.account, '平台账号');
  const status = choice(input.status, ['complete','partial','blocked','login','failed'], '同步结果');
  const checkedAt = timestamp(input.checkedAt, '同步时间');
  const info = { platform, scope, account, checkedAt, status, note: requiredString(input.note, '本次核对范围') };
  return transaction(db, () => {
    const syncs = setting(db, 'lastSyncs', []);
    const index = syncs.findIndex(x => x.platform === platform && x.account === account && x.scope === scope);
    const previous = syncs[index];
    if (previous?.checkedAt > checkedAt) return previous;
    info.lastCompleteAt = status === 'complete' ? checkedAt : previous?.lastCompleteAt ?? null;
    if (previous) syncs[index] = info;
    else syncs.push(info);
    saveSetting(db, 'lastSyncs', syncs);
    return info;
  });
}
