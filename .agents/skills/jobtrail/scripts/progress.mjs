import { choice, linkedMetadata, platformId, progressStages, requiredString, setting, timestamp, transaction, webUrl } from './core.mjs';
import { listProgress, threadLinks } from './history.mjs';
import { conversations, enrichPipeline } from './followups.mjs';
import { interviewTarget, interviewTargets, readInterviews } from './interviews.mjs';
import { chatMetadata } from './messages.mjs';

function latestObservation(previous, current) {
  return current && (!previous || current.checkedAt >= previous.checkedAt) ? current : previous ?? null;
}

export function upsertJobProgress(db, input, initialize = false) {
  const { platform, account, threadId, metadata, stage, read } = input;
  const linkedJobs = threadId ? db.prepare(`
    SELECT DISTINCT job_id FROM job_progress
    WHERE platform = ? AND account = ? AND thread_id = ? AND job_id IS NOT NULL LIMIT 2
  `).all(platform, account, threadId) : [];
  const jobId = input.jobId ?? (linkedJobs.length === 1 ? linkedJobs[0].job_id : null);
  const target = jobId ? `job:${jobId}` : `thread:${threadId}`;
  const lookup = db.prepare('SELECT body, thread_id FROM job_progress WHERE platform = ? AND account = ? AND target = ?');
  const row = lookup.get(platform, account, target);
  const previous = row ? JSON.parse(row.body) : {};
  const unlinkedTarget = `thread:${threadId}`;
  const canLink = jobId && threadId && linkedJobs.every(link => link.job_id === jobId);
  const unlinkedRow = canLink ? lookup.get(platform, account, unlinkedTarget) : null;
  const unlinked = unlinkedRow ? JSON.parse(unlinkedRow.body) : {};
  const previousStage = latestObservation(unlinked.stage, previous.stage);
  const previousRead = latestObservation(unlinked.read, previous.read);
  const lastCheck = latestObservation(previous.stage, previous.read)?.checkedAt;
  const inputCheck = latestObservation(stage, read)?.checkedAt;
  const stale = lastCheck && inputCheck < lastCheck;
  const linkedThread = (stale ? row?.thread_id : threadId) ?? row?.thread_id ?? threadId ?? null;
  const sameThread = !row?.thread_id || row.thread_id === linkedThread;
  const inputMatchesThread = !threadId || threadId === linkedThread;
  const readForThread = latestObservation(inputMatchesThread ? unlinked.read : null, sameThread ? previous.read : null);
  const currentLink = inputMatchesThread ? metadata.threadUrl ?? unlinked.metadata?.threadUrl : null;
  const previousLink = sameThread ? previous.metadata?.threadUrl : null;
  const next = {
    metadata: stale ? { ...metadata, ...unlinked.metadata, ...previous.metadata }
      : { ...unlinked.metadata, ...previous.metadata, ...metadata },
    stage: initialize && previousStage ? previousStage : latestObservation(previousStage, stage),
    read: latestObservation(readForThread, inputMatchesThread ? read : null),
  };
  const link = stale ? previousLink ?? currentLink : currentLink ?? previousLink;
  if (link) next.metadata.threadUrl = link;
  else delete next.metadata.threadUrl;
  db.prepare(`
    INSERT INTO job_progress VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(platform, account, target) DO UPDATE
    SET job_id = excluded.job_id, thread_id = excluded.thread_id, body = excluded.body
  `).run(platform, account, target, jobId, linkedThread, JSON.stringify(next));
  if (unlinkedRow) {
    db.prepare('DELETE FROM job_progress WHERE platform = ? AND account = ? AND target = ?')
      .run(platform, account, unlinkedTarget);
  }
  return {
    platform, account, jobId, threadId: linkedThread,
    previousStage: previousStage?.value ?? null, stage: next.stage?.value ?? null,
    previousReadWithoutReply: previousRead?.value ?? null, readWithoutReply: next.read?.value ?? null,
  };
}

export function saveJobProgress(db, inputs) {
  if (!Array.isArray(inputs)) throw new Error('求职进展应为列表');
  return transaction(db, () => {
    const changes = [];
    for (const input of inputs) {
      const platform = platformId(input.platform);
      const account = requiredString(input.account, '平台账号标识');
      const jobId = input.jobId == null ? null : requiredString(input.jobId, '岗位 ID');
      const threadId = input.threadId == null ? null : requiredString(input.threadId, '会话 ID');
      if (!jobId && !threadId) throw new Error('求职进展须对应岗位或会话');
      const checkedAt = timestamp(input.checkedAt, '核对时间');
      const evidence = requiredString(input.evidence, '岗位或会话核对凭据');
      const stage = input.stage === undefined ? null : {
        value: choice(input.stage, progressStages, '进展状态'), checkedAt, evidence,
      };
      const isRead = input.readWithoutReply;
      if (isRead != null && typeof isRead !== 'boolean') throw new Error('已读未回应为布尔值或 null');
      const read = isRead === undefined ? null : { value: isRead, checkedAt, evidence };
      if (!stage && !read) throw new Error('填写已经核实的进展或已读未回标记');
      const result = upsertJobProgress(db, { platform, account, jobId, threadId, metadata: linkedMetadata(input), stage, read });
      if (result.previousStage !== result.stage || result.previousReadWithoutReply !== result.readWithoutReply) {
        changes.push(result);
      }
    }
    return { seen: inputs.length, changes };
  });
}

export function listPipeline(db, platform, account, jobIds, {
  stage, company, thread, override, includeUnlinked, excludeActionId, selectedReplyJobId,
} = {}) {
  if (!db) return [];
  const hasProgress = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'job_progress'").get();
  const saved = hasProgress ? db.prepare(`
    SELECT platform, account, job_id AS jobId, thread_id AS threadId, body FROM job_progress
    WHERE (? IS NULL OR platform = ?) AND (? IS NULL OR account = ?)
  `).all(platform ?? null, platform ?? null, account ?? null, account ?? null) : [];
  const events = listProgress(db, platform, account, [], {});
  const pendingApplications = new Set();
  const threads = conversations(db, platform, account, excludeActionId, pendingApplications);
  const threadKey = entry => JSON.stringify([entry.platform, entry.account, entry.threadId]);
  const jobsByThread = new Map();
  const messageLinks = [...threads.values()].filter(t => t.messages.length).map(t => ({
    platform: t.platform, account: t.account, threadId: t.threadId,
    jobId: t.jobs.size === 1 ? [...t.jobs][0] : null,
  }));
  for (const entry of [...events, ...saved, ...messageLinks]) {
    if (!entry.jobId || !entry.threadId) continue;
    const key = threadKey(entry);
    const known = jobsByThread.get(key);
    jobsByThread.set(key, known === undefined || known === entry.jobId ? entry.jobId : null);
  }

  const entries = new Map();
  function entryFor(source) {
    const jobId = source.jobId ?? jobsByThread.get(threadKey(source)) ?? null;
    const target = jobId ? `job:${jobId}` : `thread:${source.threadId}`;
    const key = JSON.stringify([source.platform, source.account, target]);
    if (!entries.has(key)) {
      entries.set(key, {
        platform: source.platform, account: source.account, jobId, threadId: source.threadId,
        applied: false, resumeSent: false, contacted: false, metadata: {},
      });
    }
    const entry = entries.get(key);
    entry.threadId ??= source.threadId;
    return entry;
  }

  for (const event of events) {
    const entry = entryFor(event);
    entry.metadata = { ...linkedMetadata(event), ...entry.metadata };
    entry.applied ||= event.kind === 'apply';
    entry.resumeSent ||= event.kind === 'resume_sent';
    entry.contacted ||= event.kind === 'contact';
    if (event.kind !== 'contact' && event.replyStatus !== 'unchecked') {
      if (entry.resumeReply !== 'replied') entry.resumeReply = event.replyStatus;
    }
    if (event.replyStatus === 'replied' && entry.fallbackStage !== 'talking') {
      entry.fallbackStage = 'talking';
      entry.fallbackCheckedAt = event.replyAt ?? event.replyCheckedAt;
    } else if (event.replyStatus === 'waiting' && !entry.fallbackStage) {
      entry.fallbackStage = 'waiting';
      entry.fallbackCheckedAt = event.replyCheckedAt;
    }
    if (event.lastOutboundAt && event.lastOutboundAt > (entry.lastOutboundAt ?? '')) entry.lastOutboundAt = event.lastOutboundAt;
  }
  for (const row of saved) {
    const entry = entryFor(row);
    const progress = JSON.parse(row.body);
    const { threadUrl, ...metadata } = progress.metadata;
    const observation = latestObservation(progress.stage, progress.read);
    const prior = latestObservation(entry.stageObservation, entry.readObservation);
    if (row.threadId && row.threadId !== entry.threadId && latestObservation(prior, observation) === observation) {
      entry.threadId = row.threadId;
      entry.readObservation = null;
      delete entry.metadata.threadUrl;
    }
    entry.metadata = { ...entry.metadata, ...metadata };
    entry.stageObservation = latestObservation(entry.stageObservation, progress.stage);
    if (!row.threadId || row.threadId === entry.threadId) {
      if (threadUrl) entry.metadata.threadUrl = threadUrl;
      entry.readObservation = latestObservation(entry.readObservation, progress.read);
    }
  }

  if (includeUnlinked) {
    const known = new Set([...entries.values()].filter(e => e.threadId).map(threadKey));
    for (const link of messageLinks) {
      if (known.has(threadKey(link))) continue;
      const item = entryFor(link);
      if (!item.applied && !item.contacted && !item.resumeSent && !item.stageObservation) item.messageOnly = true;
    }
  }
  // Job-level tracking keeps one row even when a second recruiter takes over.
  // Only a selected reply can request the other thread's own, local evidence.
  if (selectedReplyJobId && platform && account && thread && ![...entries.values()].some(row => row.threadId === thread)) {
    const selected = { platform, account, jobId:selectedReplyJobId, threadId:thread };
    const key = JSON.stringify([platform, account, 'job:' + selectedReplyJobId]);
    const primary = entries.get(key);
    const group = threads.get(threadKey(selected));
    const meta = chatMetadata(db, selected);
    if (!primary?.threadId || primary.stageObservation?.value === 'rejected' ||
        jobsByThread.get(threadKey(selected)) !== selectedReplyJobId ||
        !group?.messages.some(msg => msg.jobId === selectedReplyJobId) || group.jobs.size !== 1 ||
        (meta.jobId && meta.jobId !== selectedReplyJobId)) return [];
    // A referral can have both a job archive and an older thread-only archive.
    // A different message ID alone cannot establish that it arrived later.
    const latest = group.messages.at(-1);
    for (const target of [selected, { ...selected, jobId:null }]) {
      const archive = setting(db, 'archive:' + interviewTarget(target), null);
      if (archive && (latest.direction !== 'incoming' || latest.id === archive.message ||
          !(Date.parse(latest.sentAt) > Date.parse(archive.at)))) return [];
    }
    entries.set(key, { ...selected, messageOnly:true, applied:false, resumeSent:false, contacted:false,
      metadata:linkedMetadata({ company:primary.metadata.company, ...meta }) });
  }
  const threadLookup = threadLinks(db);
  const interviews = new Map(readInterviews(db).flatMap(item => interviewTargets(item).map(target => [target, item])));
  const threadCounts = new Map();
  for (const entry of entries.values()) {
    if (entry.threadId) {
      const key = threadKey(entry);
      threadCounts.set(key, (threadCounts.get(key) ?? 0) + 1);
    }
  }
  const results = [];
  for (const entry of entries.values()) {
    const { metadata, stageObservation, readObservation, fallbackStage, fallbackCheckedAt, ...identity } = entry;
    const newerReply = stageObservation?.value === 'waiting' && fallbackStage === 'talking'
      && fallbackCheckedAt > stageObservation.checkedAt;
    const status = newerReply ? 'talking' : stageObservation?.value ?? fallbackStage ?? null;
    if (jobIds.length && !jobIds.includes(entry.jobId)) continue;
    if (thread && entry.threadId !== thread) continue;
    const threadUrl = metadata.threadUrl ?? (entry.threadId
      ? webUrl(threadLookup.get(entry.platform, entry.account, entry.threadId)?.url) : null);
    const interview = interviews.get(interviewTarget(entry)) ?? (threadCounts.get(threadKey(entry)) === 1
      ? interviews.get(interviewTarget({ ...entry, jobId: null })) : null);
    const conversation = entry.threadId ? threads.get(threadKey(entry)) : null;
    const uniquelyLinked = conversation && threadCounts.get(threadKey(entry)) === 1
      && (!conversation.jobs.size || conversation.jobs.size === 1 && conversation.jobs.has(entry.jobId));
    const hasConversation = Boolean(uniquelyLinked && (conversation.messages.length
      || conversation.actions.some(action => action.status === 'verified')));
    results.push({
      ...identity, ...metadata, threadUrl, hasConversation,
      pendingApplication: pendingApplications.has(JSON.stringify([entry.platform,entry.account,entry.jobId])),
      ambiguousThread: Boolean(entry.threadId && (threadCounts.get(threadKey(entry)) > 1 || (conversation && !uniquelyLinked))),
      interview: interview ? { id: interview.id, status: interview.status, round: interview.rounds.length,
        updatedAt: interview.updatedAt,
        hadInvitation: Boolean(interview.platformAppointments?.some(row=>row.status==='arranged')),
        hadOffer: [interview.status, ...(interview.history ?? []).map(event => event.status)]
          .some(value => ['offer','accepted','onboarded'].includes(value)) } : null,
      stage: status, stageCheckedAt: newerReply ? fallbackCheckedAt : stageObservation?.checkedAt ?? fallbackCheckedAt ?? null,
      stageEvidence: newerReply ? '已有后续来信' : stageObservation?.evidence ?? null,
      readWithoutReply: readObservation?.value ?? null, readCheckedAt: readObservation?.checkedAt ?? null,
      readEvidence: readObservation?.evidence ?? null,
    });
  }
  return enrichPipeline(db, results, threads, override)
    .filter(entry => !stage || entry.currentStage === stage)
    .filter(entry => !company || entry.company?.toLowerCase().includes(company.toLowerCase()));
}
