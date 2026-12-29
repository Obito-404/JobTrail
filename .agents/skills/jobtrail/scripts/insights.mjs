import { chinaDate, employerKey, setting } from './core.mjs';
import { jobSources } from './lifecycle.mjs';
import { activeAccounts, describeSearch, effectivePrefs, validatedPreferences } from './profile.mjs';
import { listJobs } from './listings.mjs';
import { startingSalary } from './salary.mjs';
import { listPipeline } from './progress.mjs';
import { jobKey, repairQueue } from './repair.mjs';
import { threadKey } from './followups.mjs';
import { platforms } from './platforms.mjs';
import { readInterviews } from './interviews.mjs';

const hasInvitation = row => row?.currentStage === 'interview' || row?.currentStage === 'scheduled';

function salaryBand(min) {
  if (!min) return '未标明';
  if (min < 10000) return '低于 10K';
  if (min < 15000) return '10K 至不足 15K';
  if (min < 20000) return '15K 至不足 20K';
  if (min < 30000) return '20K 至不足 30K';
  return '30K 及以上';
}

function area(job) {
  const address = (Array.isArray(job?.address) ? job.address[0] : job?.address) || '';
  const local = address.replace(/^[\u4e00-\u9fa5]{2,6}省/, '');
  const city = job?.location?.replace(/市$/, '');
  const short = city && local.startsWith(city) ? local.slice(city.length).replace(/^市?[-·\s]*/, '') : local;
  const district = job?.district || short.match(/^([\u4e00-\u9fa5]{2,6}?(?:街道|镇|区))/)?.[1];
  return [...new Set([job?.location, district].filter(Boolean))].join(' · ') || '未标明';
}

function report(data, names = []) {
  const groups = new Map();
  function get(label) {
    if (!groups.has(label)) groups.set(label, { label, count: 0, replied: 0, waiting: 0, unknown: 0, interviews: 0 });
    return groups.get(label);
  }
  names.forEach(get);
  for (const { label, outcome, interview } of data) {
    const row = get(label);
    row.count++;
    row[outcome === 'replied' || outcome === 'waiting' ? outcome : 'unknown']++;
    if (interview) row.interviews++;
  }
  return [...groups.values()].map(row => {
    const known = row.replied + row.waiting;
    return { ...row, known, replyRate: known ? row.replied / known : null,
      interviewRate: row.count ? row.interviews / row.count : null };
  }).sort((a,b) => b.count - a.count);
}

// Selection follows the active account. Historical conversion statistics below
// still include earlier accounts.
export function selectJobs(jobs, pipeline, prefs, now = new Date(), accounts = []) {
  const active = new Map(accounts.map(a => [a.platform,a.account]));
  const trackedJobs = new Set(pipeline.filter(row => row.jobId &&
    (!active.has(row.platform) || active.get(row.platform) === row.account)).map(row => jobKey(row.platform, row.jobId)));
  const day = chinaDate.format(now);
  return jobs.map(job => {
    const tracked = trackedJobs.has(jobKey(job.platform, job.id));
    const inScope = prefs.platforms.includes(job.platform);
    const newEligible = inScope && !tracked && job.screen.status === 'eligible'
      && Boolean(job.firstSeen) && chinaDate.format(new Date(job.firstSeen)) === day;
    const newMatched = newEligible && !job.matchStale && ['high','medium'].includes(job.match?.level);
    return { job, tracked, inScope, newEligible, newMatched };
  });
}

function counts(rows) {
  const result = { total: 0, eligible: 0, review: 0, excluded: 0, untracked: 0, reviewAllowed: 0, reviewAllowedUntracked: 0 };
  for (const { job, tracked, inScope } of rows) {
    if (!inScope) continue;
    result.total++;
    result[job.screen.status]++;
    if (!tracked && job.screen.status === 'eligible') result.untracked++;
    if (job.screen.status === 'review' && job.applicationCheck.reviewAllowed) {
      result.reviewAllowed++;
      if (!tracked) result.reviewAllowedUntracked++;
    }
  }
  return result;
}

export function previewSelection(db, changes) {
  const prefs = validatedPreferences(db,changes);
  const {jobs,pipeline,accounts,prefs:stored} = jobSources(db);
  const now = new Date();
  const current = selectJobs(jobs,pipeline,stored,now,accounts);
  const rows = Object.keys(changes).length
    ? selectJobs(listJobs(db, null, changes, []), pipeline, prefs, now, accounts) : current;
  const scoped = rows.filter(row => row.inScope);
  const excluded = new Map();
  for (const { job: { screen } } of scoped) {
    if (screen.status !== 'excluded') continue;
    const [reason] = screen.reasons;
    excluded.set(reason, (excluded.get(reason) ?? 0) + 1);
  }
  const exclusions = [...excluded].map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason, 'zh-CN'));
  return { before: counts(current), after: counts(scoped), rows: scoped, search: describeSearch(prefs), exclusions };
}

// The funnel counts one opportunity per deliberately linked interview.
function funnel(pipeline) {
  const groups = new Map();
  for (const row of pipeline) {
    if (!row.applied && !row.resumeSent) continue;
    const id = row.interview?.id ?? row;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  const count = check => [...groups.values()].filter(rows => rows.some(check)).length;
  const interviewed = row => row.currentStage === 'interview' || Boolean(row.interview && (row.interview.status !== 'needs_review' || row.interview.hadInvitation));
  return {
    sent: groups.size,
    replies: count(row => interviewed(row) || row.resumeReply === 'replied'),
    interviews: count(interviewed),
    offers: count(row => row.interview?.hadOffer),
    onboarded: count(row => row.currentStage === 'onboarded'),
  };
}

function companyReview(db, pipeline, jobs) {
  const counts = () => ({ sent: new Set(), interviews: new Set(), interviewed: new Set(), upcoming: new Set(), unknownSent: 0 });
  const total = counts();
  const groups = new Map(Object.keys(platforms).map(id => [id, counts()]));
  const linked = new Map();
  const companyOf = row => employerKey(row.company || jobs.get(jobKey(row.platform, row.jobId))?.company);
  for (const row of pipeline) {
    if (row.interview?.id) {
      const sources = linked.get(row.interview.id) ?? new Set();
      sources.add(row.platform);
      linked.set(row.interview.id, sources);
    }
    if (!row.applied && !row.resumeSent) continue;
    const company = companyOf(row);
    for (const group of [total, groups.get(row.platform)]) {
      if (company) group.sent.add(company);
      else group.unknownSent++;
    }
  }

  const interviewStarted = new Set(['interviewing', 'awaiting_result', 'passed', 'offer', 'accepted', 'onboarded', 'interview_failed']);
  function addInterview(company, sources, status, history = []) {
    const stages = [status, ...history.map(event => event.status)];
    if (!company || stages.every(stage => stage === 'needs_review')) return;
    if (!sources.size) sources = new Set([null]);
    for (const platform of sources) if (!groups.has(platform)) groups.set(platform, counts());
    for (const group of [total, ...[...sources].map(platform => groups.get(platform))]) {
      group.interviews.add(company);
      if (stages.some(stage => interviewStarted.has(stage))) group.interviewed.add(company);
      if (status === 'scheduled') group.upcoming.add(company);
    }
  }
  for (const entry of readInterviews(db)) {
    const sources = linked.get(entry.id) ?? new Set();
    if (entry.platform) sources.add(entry.platform);
    const history = [...(entry.history??[])];
    if(entry.platformAppointments?.some(row=>row.status==='arranged')) history.push({status:'scheduled'});
    addInterview(employerKey(entry.company), sources, entry.status, history);
  }
  for (const row of pipeline) {
    if (!row.interview && hasInvitation(row)) addInterview(companyOf(row), new Set([row.platform]), 'scheduled');
  }
  const summarize = group => ({ sent: group.sent.size, interviews: group.interviews.size,
    interviewed: group.interviewed.size, upcoming: group.upcoming.size, unknownSent: group.unknownSent });
  return { total: summarize(total), platforms: [...groups].map(([platform, group]) => ({
    platform, name: platforms[platform]?.name ?? '未关联平台', ...summarize(group),
  })) };
}

export function buildInsights(db, jobs, pipeline, actions, prefs = effectivePrefs(db), now = new Date(),
  selection = selectJobs(jobs, pipeline, prefs, now, activeAccounts(db)), allThreads) {
  const byId = new Map(jobs.map(job => [jobKey(job.platform, job.id), job]));
  const day = chinaDate.format(now);
  const count = pred => pipeline.filter(pred).length;
  const repair = repairQueue(jobs, pipeline, { limit: 0 });
  const latest = {};
  for (const entry of pipeline) {
    if (entry.lastSyncAt && entry.lastSyncAt > (latest[entry.platform] ?? '')) latest[entry.platform] = entry.lastSyncAt;
  }
  const recent = setting(db, 'lastSyncs', []).map(({ platform, checkedAt, status, scope, lastCompleteAt }) =>
    ({ platform, checkedAt, status, scope, lastCompleteAt }));
  const unlinkedReview = (allThreads ?? listPipeline(db, null, null, [], { includeUnlinked: true }))
    .filter(row => row.messageOnly && row.needsReply).length;
  const summary = {
    day, generatedAt: now.toISOString(), latest, syncs: recent,
    tracked: pipeline.length, savedJobs: jobs.length, missingDetail: repair.missingDetail, withoutLink: repair.withoutLink,
    awaitingReview: count(t => t.needsReply), unlinkedReview,
    interviews: new Set(pipeline.filter(hasInvitation).map(row => row.interview?.id ?? row)).size, unanswered: count(t => t.currentStage === 'unanswered'),
    followupReady: count(t => t.followupReady), readFollowups: count(t => t.followupReady && t.readWithoutReply),
    unknown: count(t => t.currentStage === 'unknown'), pending: actions.filter(row => row.status === 'pending').length,
    newEligible: selection.filter(row => row.newEligible).length,
    newMatched: selection.filter(row => row.newMatched).length,
    favorites: jobs.filter(job => job.favoriteAt).length,
    followupDays: prefs.followupDays, maxFollowups: prefs.maxFollowups,
    closed: jobs.filter(j => j.availability?.status === 'closed').length,
    withCoordinates: jobs.filter(j => j.workplaceCoordinates?.length).length,
  };

  const sent = pipeline.filter(row => row.applied || row.resumeSent).map(row => {
    const job = byId.get(jobKey(row.platform, row.jobId));
    return {
      platform: platforms[row.platform].name, salary: salaryBand(startingSalary(job)),
      area: area(job), role: (!job?.matchStale && job?.match?.role) || row.title || job?.title || '未标明',
      outcome: row.resumeReply, interview: hasInvitation(row),
    };
  });
  const breakdown = field => report(sent.map(item => ({ ...item, label: item[field] })),
    field === 'platform' ? Object.values(platforms).map(p => p.name) : []);
  const variants = new Map();
  for (const row of actions) {
    const msg = row.body;
    if (row.status !== 'verified' || !['message','contact'].includes(msg.kind) || !msg.text || !msg.variant) continue;
    const key = threadKey({ ...msg, threadId: msg.target });
    if (!variants.has(key) || row.id < variants.get(key).id) variants.set(key, row);
  }
  const byThread = new Map(pipeline.filter(t => t.threadId).map(t => [threadKey(t), t]));
  const copy = report([...variants].map(([key, row]) => {
    const entry = byThread.get(key);
    const time = row.body.eventAt;
    const confirmed = time && entry?.lastInboundAt > time;
    const waiting = time && entry?.stage === 'waiting' && entry.stageCheckedAt >= time;
    return { label: row.body.variant, outcome: confirmed ? 'replied' : waiting ? 'waiting' : 'unknown',
      interview: hasInvitation(entry) };
  }));
  return { summary, effectiveness: { funnel:funnel(pipeline), companies: companyReview(db, pipeline, byId), total: report(sent.map(s => ({ ...s, label: '全部' })), ['全部'])[0],
    platform: breakdown('platform'), role: breakdown('role'), area: breakdown('area'),
    salary: breakdown('salary'), copy } };
}

export function readOverview(db, now = new Date()) {
  const sources = jobSources(db);
  const {jobs,pipeline,actions,prefs,accounts,allThreads} = sources;
  const selection = selectJobs(jobs,pipeline,prefs,now,accounts);
  const report = buildInsights(db,jobs,pipeline,actions,prefs,now,selection,allThreads);
  return {sources,selection,report};
}

export function insights(db) {
  return readOverview(db).report;
}
