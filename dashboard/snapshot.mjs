import { createHash, randomUUID } from 'node:crypto';
import { workScheduleLabels } from '../.agents/skills/jobtrail/scripts/work-schedule.mjs';
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
export { dataDirectory } from '../.agents/skills/jobtrail/scripts/os/index.mjs';
import { DatabaseSync } from 'node:sqlite';
import { publicJobUrl } from '../.agents/skills/jobtrail/scripts/job-links.mjs';
import { chatKey } from '../.agents/skills/jobtrail/scripts/messages.mjs';
import { workplacePlaces } from '../.agents/skills/jobtrail/scripts/locations.mjs';
import { buildInsights, selectJobs } from '../.agents/skills/jobtrail/scripts/insights.mjs';
import { dailyJobDetails } from '../.agents/skills/jobtrail/scripts/round-reports.mjs';
import { buildLifecycle } from '../.agents/skills/jobtrail/scripts/lifecycle.mjs';
import { activeAccounts } from '../.agents/skills/jobtrail/scripts/profile.mjs';
import { interviewEnded, interviewGroup, interviewLabels, interviewStatuses, readInterviews } from '../.agents/skills/jobtrail/scripts/interviews.mjs';
import {
  actionRecovery, currentResumeRow, effectivePrefs, listActions, listHistory, listJobs, listPipeline, openStore, progressStages,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { platforms } from '../.agents/skills/jobtrail/scripts/platforms.mjs';
import { savedMatchAssessment } from '../.agents/skills/jobtrail/scripts/listings.mjs';
import { exclusionCategory, historicalRecheck, reviewCategories } from '../.agents/skills/jobtrail/scripts/review-reasons.mjs';

export const dashboardTemplate = new URL('./index.template.html', import.meta.url);

const jobKey = (platform, id) => JSON.stringify([platform, id]);
const key = (item, id) => JSON.stringify([item.platform, item.account, id]);
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });
function proof(value) {
  return value?.replace(/https?:\/\/\S+/gi, '[链接]')
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[手机号]')
    .replace(/[\w.+-]+@[\w.-]+\.[\w.-]+/g, '[邮箱]').slice(0, 350) ?? null;
}

function addIndex(index, id, entry) {
  if (!index.has(id)) index.set(id, entry);
  else if (index.get(id) !== entry) index.set(id, null);
}

function summarizePlatforms(jobs, records, events, latest) {
  const summary = Object.fromEntries(Object.entries(platforms).map(([platform, { name }]) => [platform, {
    name, savedJobs: 0, tracked: 0, resumesSent: 0, contactOnly: 0, readWithoutReply: 0, pendingApplications: 0,
    stages: Object.fromEntries([...progressStages, ...interviewStatuses, 'unanswered', 'archived', 'unknown'].map(stage => [stage, 0])),
    lastCheckedAt: latest[platform] ?? null,
  }]));
  for (const job of jobs) {
    if (Object.hasOwn(summary, job.platform)) summary[job.platform].savedJobs += 1;
  }
  for (const record of records) {
    if (!Object.hasOwn(summary, record.platform)) continue;
    const counts = summary[record.platform];
    const sent = record.applied || record.resumeSent;
    counts.tracked += 1;
    if (sent) counts.resumesSent += 1;
    if (!sent && record.contacted) counts.contactOnly += 1;
    if (record.read === true) counts.readWithoutReply += 1;
    counts.stages[record.currentStage] += 1;
  }
  for (const event of events) {
    if (event.kind === 'apply' && event.result === 'pending' && Object.hasOwn(summary, event.platform)) {
      summary[event.platform].pendingApplications += 1;
    }
  }
  return summary;
}

export function jobCard({ job, tracked, inScope, newMatched, newEligible, check }) {
  const matchAssessment = savedMatchAssessment(job);
  const match = matchAssessment?.status === 'review' ? 'review' : job.matchStale ? null : job.match?.level ?? null;
  return {
    platform: job.platform, id: job.id, title: job.title, company: job.company,
    city: job.location ?? null, url: publicJobUrl(job.url, job.platform, job.id),
    availability: job.availability?.status ?? 'unknown', eligible: job.screen.status === 'eligible',
    salary: job.salaryLabel || (job.monthlyMinCny ? job.monthlyMinCny + ' 元起' : null),
    workSchedule: workScheduleLabels[job.screen.workSchedule] ?? job.screen.priorityNote,
    workScheduleEvidence: proof(job.screen.workScheduleEvidence), workScheduleReview: job.screen.workScheduleReview,
    match,
    favoriteAt: job.favoriteAt ?? null, blocked: job.screen.companyMode === 'blocked', interviewExcluded: job.screen.interviewExcluded,
    interviewId: job.screen.interviewId,
    status: job.screen.status, reasons: job.screen.reasons,
    exclusionCategory: job.screen.status === 'excluded' ? exclusionCategory(job.screen.reasons[0])
      : match === 'low' ? exclusionCategory(job.match.reason, job.match.role) : null,
    reviewCategories: check?.decision.reviewCategories ?? reviewCategories({ assessment:job.screen, screenReasons:job.screen.reasons }),
    reviewAllowed: check?.decision.reviewAllowed ?? Boolean(job.applicationCheck?.reviewAllowed),
    distanceKm: job.screen.distanceKm,
    firstSeen: job.firstSeen, lastSeen: job.lastSeen,
    matchReason: proof(matchAssessment?.reason),
    matchAt: job.matchStale ? null : job.match?.assessedAt ?? null,
    matchReviewCategories: matchAssessment?.reviewCategories ?? [],
    hasMatch: Boolean(job.match),
    matchStale: job.matchStale,
    matchDate: Number.isFinite(Date.parse(job.match?.assessedAt)) ? day.format(new Date(job.match.assessedAt)) : null,
    matchGaps: job.matchStale ? [] : (job.match?.gaps ?? []).map(proof),
    platformContactHint: /继续聊|沟通中|继续沟通/.test(job.availability?.evidence || '') ? proof(job.availability.evidence) : null,
    tracked, inScope, newMatched, newEligible,
  };
}

export const recordKey = entry => createHash('sha256').update(JSON.stringify([
  entry.platform, entry.account, entry.jobId ?? null, entry.threadId ?? null,
])).digest('hex');

export const messageKey = row => row.latestMessageId
  ? createHash('sha256').update(JSON.stringify([recordKey(row),row.latestMessageId])).digest('hex') : null;

function interviewOrder(entry) {
  if (entry.ended) return 3;
  if (entry.status === 'scheduled' && entry.date) return 0;
  return entry.status === 'needs_review' ? 2 : 1;
}

function compareInterviews(a, b) {
  const priority = interviewOrder(a) - interviewOrder(b);
  if (priority) return priority;
  if (interviewOrder(a) === 0) {
    return a.date.localeCompare(b.date) || (a.time || '24:00').localeCompare(b.time || '24:00');
  }
  return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
}

function buildSnapshot(db) {
  const savedJobs = listJobs(db, undefined, {}, []);
  const jobs = new Map(savedJobs.map(job => [jobKey(job.platform, job.id), job]));
  const history = new Map(listHistory(db, undefined, undefined, []).map(event => [event.id, event]));
  const allThreads = listPipeline(db, undefined, undefined, [], { includeUnlinked:true });
  const pipeline = allThreads.filter(row => !row.messageOnly || jobs.has(jobKey(row.platform,row.jobId)));
  const now = new Date();
  const prefs = effectivePrefs(db);
  const accounts = activeAccounts(db);
  const selection = selectJobs(savedJobs, pipeline, prefs, now, accounts);
  const byJob = new Map();
  const byThread = new Map();
  const latest = {};

  function observe(platform, time) {
    if (time && time > (latest[platform] ?? '')) latest[platform] = time;
  }

  const records = pipeline.map((entry, id) => {
    const job = jobs.get(jobKey(entry.platform, entry.jobId));
    const match = job?.match;
    const record = {
      key: recordKey(entry), messageKey: messageKey(entry), hasThread: Boolean(entry.threadId),
      chatKey: entry.threadId ? chatKey(entry) : null,
      needsReply: entry.needsReply, followupReady: entry.followupReady, followupReason: entry.followupReason,
      followupCount: entry.followupCount, stopped: entry.stopped, lastInboundAt: entry.lastInboundAt,
      lastSyncAt: entry.lastSyncAt, sentAt: entry.lastOutboundAt, hasDetail: Boolean(job?.description),
      availability: job?.availability?.status ?? 'unknown', availabilityAt: job?.availability?.checkedAt,
      detailAt: job?.detailCheckedAt, companyMode: entry.companyMode, interviewExcluded: entry.interviewExcluded,
      interview: entry.interview, currentStage: entry.currentStage, clarifying: entry.clarifying,
      distanceKm: job?.screen.distanceKm ?? null, salary: job?.salaryLabel ?? null,
      matchStale: job?.matchStale, match: !match || job.matchStale ? null : {
        level: match.level, reason: proof(match.reason), advice: proof(match.advice),
        strengths: match.strengths.map(proof), gaps: match.gaps.map(proof), assessedAt: match.assessedAt,
      },
      id, listingId: job && (!entry.company || entry.company === job.company) ? job.id : null,
      platform: entry.platform, company: entry.company ?? job?.company ?? null,
      title: entry.title ?? job?.title ?? null, recruiter: entry.recruiter ?? null,
      city: job?.location ?? null, url: publicJobUrl(entry.jobUrl, entry.platform, entry.jobId) ?? publicJobUrl(job?.url, entry.platform, entry.jobId),
      applied: entry.applied, resumeSent: entry.resumeSent, contacted: entry.contacted,
      stage: entry.stage ?? 'unknown', stageAt: entry.stageCheckedAt, stageProof: proof(entry.stageEvidence),
      read: entry.readWithoutReply, readAt: entry.readCheckedAt,
      lastOutboundAt: entry.lastOutboundAt ?? null, events: [],
    };
    if (entry.jobId) addIndex(byJob, key(entry, entry.jobId), record);
    if (entry.threadId) addIndex(byThread, key(entry, entry.threadId), record);
    observe(entry.platform, entry.stageCheckedAt);
    observe(entry.platform, entry.readCheckedAt);
    observe(entry.platform, entry.lastSyncAt);
    return record;
  });

  // Older history entries can carry a thread that differs from the latest progress observation.
  for (const event of history.values()) {
    if (event.jobId && event.threadId) {
      const record = byJob.get(key(event, event.jobId));
      if (record) addIndex(byThread, key(event, event.threadId), record);
    }
  }

  const actions = listActions(db, undefined, undefined, []);
  const events = actions.map(row => {
    const action = row.body;
    const known = history.get(row.id);
    const isApply = action.kind === 'apply';
    const jobId = isApply ? action.target : action.jobId;
    const threadId = isApply ? action.threadId : action.target;
    const record = (jobId && byJob.get(key(action, jobId)))
      ?? (threadId && byThread.get(key(action, threadId)));
    const job = jobId ? jobs.get(jobKey(action.platform, jobId)) : null;
    const event = {
      id: row.id, record: record?.id ?? null, platform: action.platform, kind: action.kind,
      result: row.status, followup: action.kind === 'message' && action.operation?.startsWith('follow-up:'),
      date: action.eventDate ?? null, at: action.eventAt ?? null,
      loggedAt: row.created_at, dateLabel: action.dateLabel ?? null,
      company: known?.company ?? action.company ?? record?.company ?? job?.company ?? action.job?.company ?? null,
      title: known?.title ?? action.title ?? record?.title ?? job?.title ?? action.job?.title ?? null,
      city: record?.city ?? job?.location ?? action.job?.location ?? null,
      url: publicJobUrl(known?.jobUrl ?? action.jobUrl) ?? record?.url ?? publicJobUrl(job?.url ?? action.job?.url),
      proof: proof(row.evidence),
      ...(row.status === 'pending' ? { recovery:actionRecovery(action) } : {}),
    };
    if (record) {
      record.city ??= event.city;
      record.events.push(event);
    }
    return event;
  });

  for (const record of records) {
    const activity = record.events.filter(event => event.result === 'verified' && event.date);
    record.lastDay = activity.map(event => event.date).sort().at(-1) ?? null;
    record.lastAt = activity.filter(event => event.date === record.lastDay)
      .map(event => event.at).filter(Boolean).sort().at(-1) ?? null;
    if (record.lastOutboundAt && day.format(new Date(record.lastOutboundAt)) >= (record.lastDay ?? '')) {
      const outboundDay = day.format(new Date(record.lastOutboundAt));
      if (outboundDay > (record.lastDay ?? '') || record.lastOutboundAt > (record.lastAt ?? '')) {
        record.lastDay = outboundDay;
        record.lastAt = record.lastOutboundAt;
      }
    }
    if (record.lastInboundAt && day.format(new Date(record.lastInboundAt)) >= (record.lastDay ?? '')
      && record.lastInboundAt > (record.lastAt ?? '')) {
      record.lastDay = day.format(new Date(record.lastInboundAt));
      record.lastAt = record.lastInboundAt;
    }
    const update = record.interview?.updatedAt;
    if (update && day.format(new Date(update)) >= (record.lastDay ?? '') && update > (record.lastAt ?? '')) {
      record.lastDay = day.format(new Date(update));
      record.lastAt = update;
    }
    delete record.lastOutboundAt;
    record.events = record.events.map(event => event.id);
  }
  for (const event of events) {
    if (event.record !== null) event.city ??= records[event.record].city;
  }

  const platformStats = summarizePlatforms(savedJobs, records, events, latest);
  const relatedRecords = new Map();
  for (const row of records) {
    if (!row.listingId) continue;
    const id = jobKey(row.platform,row.listingId);
    const related = relatedRecords.get(id) ?? [];
    related.push(row);
    relatedRecords.set(id, related);
  }
  const sources = { history: [...history.values()], actions, pipeline, jobs: savedJobs, resumeId:currentResumeRow(db)?.id };
  const details = dailyJobDetails(db, sources, accounts, true, day.format(now));
  const currentDetails = details.current ?? details;
  const { byListing: lifecycle, byRecord } = buildLifecycle(sources, currentDetails, prefs, accounts);
  for (const record of records) {
    const state = byRecord.get(pipeline[record.id]);
    if (state) record.lifecycle = { group:state.group, phase:state.phase, label:state.label };
  }
  const workplaceJobs = selection.map(row => {
    const id = jobKey(row.job.platform, row.job.id);
    const { state, row: entry, check } = lifecycle.get(id);
    return { ...jobCard({ ...row, check }), places: workplacePlaces(row.job), lifecycle:{...state,reason:proof(state.reason)},
      recordKey:entry ? recordKey(entry) : null,
      applicationState: entry?.applied ? 'applied' : entry?.resumeSent ? 'resumeSent' : entry?.contacted ? 'contactOnly' : null,
      searchHistory: [], applicationHistory: [] };
  });
  const cards = new Map(workplaceJobs.map(job => [jobKey(job.platform, job.id), job]));
  const activityJobs = [];
  function activityCard(row, record) {
    const id = row.id ?? 'activity-' + createHash('sha256').update(row.identity).digest('hex');
    const key = jobKey(row.platform, id);
    if (cards.has(key)) return cards.get(key);
    const card = { platform: row.platform, id, title: row.title ?? record?.title ?? (row.id ? '岗位 ' + row.id : '未关联岗位'),
      company: row.company ?? record?.company ?? '公司待核实', city: record?.city ?? null,
      url: publicJobUrl(row.url) ?? record?.url ?? null, salary: record?.salary ?? null,
      status: 'unknown', tracked: Boolean(record), recordKey: record?.key ?? null,
      applicationState: record?.applied ? 'applied' : record?.resumeSent ? 'resumeSent' : record?.contacted ? 'contactOnly' : null,
      searchHistory: [], applicationHistory: [], activityOnly: true };
    cards.set(key, card);
    activityJobs.push(card);
    return card;
  }
  for (const row of details.search) {
    const card = activityCard(row, null);
    card.searchHistory.push({ date: row.date, record: row.record, initial: row.initial,
      status: row.assessment.status, reason: proof(row.assessment.reason),
      screenReasons: (row.screenReasons ?? []).map(proof),
      reviewCategories: reviewCategories(row),
      exclusionCategory: row.assessment.status === 'excluded' ? exclusionCategory(row.assessment.reason) : null,
      recheck: historicalRecheck(row),
      matchReason: proof(row.matchAssessment?.reason),
      matchReviewCategories: row.matchAssessment?.status === 'review' ? reviewCategories({assessment:row.matchAssessment}) : [],
      matchExclusionCategory: row.matchAssessment?.status === 'excluded' ? exclusionCategory(row.matchAssessment.reason) : null,
      observedAt: row.observedAt ?? null,
      matchAssessmentStatus: row.matchAssessment?.status ?? null,
      matchAssessed: Object.hasOwn(row, 'matchAssessment') ? Boolean(row.matchAssessment) : null });
  }
  for (const row of details.apply) {
    const record = row.id ? (row.account && byJob.get(key(row, row.id))) ?? relatedRecords.get(jobKey(row.platform, row.id))?.[0]
      : row.account && row.threadId ? byThread.get(key(row, row.threadId)) : null;
    const card = activityCard(row, record);
    // Search rows may have a fallback card before a confirmed application supplies its identity.
    if (card.activityOnly) {
      card.title = row.title || record?.title || card.title;
      card.company = row.company || record?.company || card.company;
      card.url ||= publicJobUrl(row.url) ?? record?.url ?? null;
      card.recordKey ||= record?.key ?? null;
      card.tracked ||= Boolean(record);
    }
    card.applicationHistory.push({ date: row.date, status: row.status, reason: proof(row.reason) });
  }
  const interviews = readInterviews(db).map(({ target, targets, platformAppointments, chatAssessment, ...entry }) => {
    const linked = records.filter(row => row.interview?.id === entry.id);
    return {
      ...entry, ...entry.rounds.at(-1), linked: Boolean(target || targets?.length),
      ...(platformAppointments ? {platformAppointments:platformAppointments.map(({account,...row})=>row)} : {}),
      ...(chatAssessment ? {chatAssessment:{status:chatAssessment.status,reason:proof(chatAssessment.reason)}} : {}),
      group: interviewGroup(entry.status), city:entry.city || linked.find(r => r.city)?.city || null,
      recordKey: linked[0]?.key ?? null, recordKeys: linked.map(r => r.key),
      ended: interviewEnded(entry.status),
    };
  });
  for (const row of records.filter(row => row.currentStage === 'interview' && row.company)) {
    interviews.push({
      recordKey: row.key, recordKeys:[row.key], group:"upcoming", linked: true, platform: row.platform, company: row.company, city: row.city,
      title: row.title, status: 'interview', updatedAt: row.stageAt, rounds: [{date:null,time:null,note:''}],
    });
  }
  return {
    generatedAt: new Date().toISOString(), savedJobs: savedJobs.length, latest,
    platformStats, records, events, interviews: interviews.sort(compareInterviews),
    interviewLabels: { ...interviewLabels, interview: '邀约待确认' },
    allowReviewCategories: prefs.allowReviewCategories,
    dailyReport: details.dailyReport,
    setup: { resume: Boolean(sources.resumeId), locations: !!prefs.locations.length,
      roles: !!prefs.roles.length, salary: prefs.monthlyMinCny != null || prefs.monthlyMaxCny != null, platforms: !!prefs.platforms.length },
    workplaceJobs, activityJobs,
    ...buildInsights(db, savedJobs, pipeline, actions, prefs, now, selection, allThreads),
  };
}

export function readSnapshot(directory) {
  const db = openStore(DatabaseSync, directory, false);
  try {
    db?.exec('BEGIN');
    const snapshot = buildSnapshot(db);
    db?.exec('COMMIT');
    return snapshot;
  } finally {
    db?.close();
  }
}

export function refreshPage(snapshot) {
  const path = new URL('./index.html', import.meta.url);
  const temporary = new URL(`./index.${randomUUID()}.next.html`, import.meta.url);
  try {
    const html = readFileSync(dashboardTemplate, 'utf8');
    const dataTag = /(<script type="application\/json" id="jobtrail-data">)[\s\S]*?(<\/script>)/;
    if (!dataTag.test(html)) throw new Error('Dashboard data section was not found.');
    const data = JSON.stringify(snapshot).replaceAll('<', '\\u003c');
    writeFileSync(temporary, html.replace(dataTag, (_, start, end) => `${start}${data}${end}`), 'utf8');
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}
