import { createHash } from 'node:crypto';
import { choice, platformId, requiredString, saveSetting, setting, timestamp, transaction } from './core.mjs';
import { chatMetadata, listMessages } from './messages.mjs';
import { listActions } from './history.mjs';
import { effectivePrefs } from './profile.mjs';
import { companyRule, listJobs } from './listings.mjs';
import { interviewEnded, interviewTarget } from './interviews.mjs';

export const threadKey = item => JSON.stringify([item.platform, item.account, item.threadId]);
const flagKey = item => 'thread:' + createHash('sha256').update(threadKey(item)).digest('hex');

export function threadSettings(db, item) {
  return item.threadId ? setting(db, flagKey(item), {}) : {};
}

export function saveThreadSettings(db, input) {
  const item = { platform: platformId(input.platform), account: requiredString(input.account, '账号'),
    threadId: requiredString(input.threadId, '会话 ID') };
  return transaction(db, () => {
    const next = threadSettings(db, item);
    if (input.stopped != null) {
      if (typeof input.stopped !== 'boolean') throw new Error('stopped 应为布尔值');
      next.stopped = input.stopped;
    }
    if (input.handledId !== undefined) {
      const latest = listMessages(db, item.platform, item.account, item.threadId).at(-1);
      if (input.handledId !== null && (latest?.direction !== 'incoming' || latest.id !== input.handledId)) {
        throw new Error('只能标记当前最后一条 HR 来信');
      }
      next.handledId = input.handledId;
    }
    if (input.checkedAt != null) {
      const checkedAt = timestamp(input.checkedAt, '会话核对时间');
      if (checkedAt >= (next.checkedAt ?? '')) {
        next.checkedAt = checkedAt;
        next.evidence = requiredString(input.evidence, '会话核对依据');
        next.needsReply = choice(input.needsReply, [true, false, null], '是否需要回复');
        const last = listMessages(db, item.platform, item.account, item.threadId).at(-1);
        if (next.needsReply && last?.direction !== 'incoming') throw new Error('先保存待处理的来信');
        next.observedId = last?.id ?? null;
      }
    }
    saveSetting(db, flagKey(item), next);
    return { ...item, ...next };
  });
}

export function conversations(db, platform, account, excludeActionId, pendingApplications = new Set()) {
  const map = new Map();
  function get(item) {
    const key = threadKey(item);
    if (!map.has(key)) map.set(key, { platform: item.platform, account: item.account, threadId: item.threadId,
      messages: [], actions: [], jobs: new Set() });
    const group = map.get(key);
    if (item.jobId) group.jobs.add(item.jobId);
    return group;
  }
  for (const msg of listMessages(db, platform, account)) get(msg).messages.push(msg);
  for (const row of listActions(db, platform, account, [])) {
    if (row.id === excludeActionId) continue;
    const action = row.body;
    if (action.kind === 'apply' && row.status === 'pending') {
      pendingApplications.add(JSON.stringify([action.platform,action.account,action.target]));
    }
    if (action.kind === 'apply' || row.status === 'failed') continue;
    get({ ...action, threadId: action.target }).actions.push({ ...action, status: row.status });
  }
  return map;
}

export function setArchived(db, row, enabled) {
  saveSetting(db, 'archive:' + interviewTarget(row), enabled
    ? { at:new Date().toISOString(), message:row.latestMessageId ?? null } : null);
}

export function setClarifying(db, row, enabled) {
  saveSetting(db, 'clarify:' + interviewTarget(row), enabled ? row.stageCheckedAt : null);
}

const dayMs = 86400000;

// A waiting thread can become due or auto-archive without a database write.
// This threshold is measured from the last send, not from local midnight.
export function nextFollowupChange(rows, prefs, now) {
  let next = Infinity;
  for (const row of rows) {
    if (!row.threadId || !row.lastOutboundAt || row.interview || !['waiting','talking'].includes(row.stage)) continue;
    const due = Date.parse(row.lastOutboundAt) + prefs.followupDays * dayMs;
    if (due > now && due < next) next = due;
  }
  return next === Infinity ? null : new Date(next).toJSON();
}

export function threadFacts(db, group, entry, job, prefs, time, savedPrefs = prefs) {
  const flags = threadSettings(db, entry);
  const messages = group?.messages ?? [];
  const actions = group?.actions ?? [];
  const sent = actions.filter(item => item.status === 'verified');
  const followups = sent.filter(item => item.operation.startsWith('follow-up:'));
  const pendingMessage = actions.some(item => item.status === 'pending');
  const pending = pendingMessage || entry.pendingApplication;
  const latest = messages.at(-1);
  const incoming = messages.findLast(msg => msg.direction === 'incoming');
  const outgoing = messages.findLast(msg => msg.direction === 'outgoing');
  const lastInboundAt = incoming?.sentAt ?? null;
  const lastOutboundAt = [entry.lastOutboundAt, outgoing?.sentAt, ...sent.map(action => action.eventAt)]
    .filter(Boolean).sort().at(-1) ?? null;
  const lastSyncAt = [flags.checkedAt, entry.stageCheckedAt, entry.readCheckedAt,
    ...messages.map(msg => msg.observedAt)].filter(Boolean).sort().at(-1) ?? null;
  const stopped = Boolean(flags.stopped);
  const rule = companyRule({ ...job, company: entry.company ?? job?.company }, prefs);
  const mode = rule?.mode ?? null;
  const blocked = mode === 'blocked';
  const interviewExcluded = rule?.source === 'interview';
  const closed = job?.availability?.status === 'closed';
  const replied = incoming && sent.some(a => a.operation === 'reply:' + incoming.id);
  const after = lastInboundAt && lastOutboundAt && lastOutboundAt > lastInboundAt;
  const waitingOnUser = latest?.direction === 'incoming' && !after && !replied && flags.handledId !== latest.id;
  const archivedAt = setting(db, 'archive:' + interviewTarget(entry), null);
  const manualArchive = Boolean(archivedAt && !entry.interview && !['interview','rejected'].includes(entry.stage)
    && !(latest?.direction === 'incoming' && latest.id !== archivedAt.message)
    && !(lastInboundAt > archivedAt.at) && !(entry.stage === 'talking' && entry.stageCheckedAt > archivedAt.at));
  const unanswered = Boolean(!manualArchive && waitingOnUser && entry.stage !== 'rejected' &&
    !(flags.observedId === latest.id && flags.needsReply === false));
  const needsReply = unanswered && !interviewEnded(entry.interview?.status);
  // A cancelled interview stays out of the inbox and all automated replies.
  const replyAfterCancellation = unanswered && !archivedAt && entry.interview?.status === 'cancelled';
  const readChanged = (lastInboundAt && lastInboundAt > (entry.readCheckedAt ?? ''))
    || (lastOutboundAt && lastOutboundAt > (entry.readCheckedAt ?? ''));
  const readWithoutReply = needsReply ? false : readChanged ? null : entry.readWithoutReply;
  const ambiguous = (group?.jobs.size ?? 0) > 1 || (entry.jobId && group?.jobs.size && !group.jobs.has(entry.jobId));
  const days = lastOutboundAt ? Math.floor((time - Date.parse(lastOutboundAt)) / dayMs) : null;
  const canFollow = !entry.interview && ['waiting', 'talking'].includes(entry.stage);
  // Derive the archive on read so later replies or corrected observations reopen just this application.
  const lastFollowupAt = followups.map(item => item.eventAt).sort().at(-1);
  const newerConversation = entry.stage === 'talking' && entry.stageCheckedAt >= lastFollowupAt;
  const archived = Boolean(canFollow && entry.threadId && !stopped && !ambiguous && !pending
    && savedPrefs.maxFollowups > 0 && followups.length >= savedPrefs.maxFollowups
    && savedPrefs.followupDays > 0 && days >= savedPrefs.followupDays
    && lastFollowupAt && !newerConversation && followups.every(item => item.eventAt) && latest?.direction !== 'incoming'
    && (!outgoing || outgoing.sentAt) && (!incoming || (lastInboundAt && lastInboundAt < lastFollowupAt)));
  const currentStage = manualArchive ? 'archived' : archived ? 'unanswered' : entry.interview?.status ?? entry.stage ?? 'unknown';
  const clarifying = currentStage === 'rejected' && !!entry.stageCheckedAt &&
    setting(db, 'clarify:' + interviewTarget(entry), null) === entry.stageCheckedAt;
  const reason = manualArchive ? '已结束沟通' : !entry.threadId ? '缺少会话' : stopped ? '已停止跟进' : interviewExcluded ? '按面试进展跳过'
    : entry.interview ? '已进入面试流程，停止投递跟进' : archived ? '跟进后长期未回复，已归档'
    : blocked ? '已设为不再推荐'
    : closed ? '岗位已下架' : entry.pendingApplication ? '正式投递结果待核实'
    : pending ? '有待核实的发送' : ambiguous ? '会话关联多个岗位'
    : !canFollow ? '当前进展不宜跟进'
    : needsReply || latest?.direction === 'incoming' ? '最后一条是来信'
    : followups.length >= prefs.maxFollowups ? '达到跟进次数'
    : days == null || (outgoing && !outgoing.sentAt) || followups.some(f => !f.eventAt)
      ? '发信时间待核实'
    : lastInboundAt && lastInboundAt >= lastOutboundAt ? '收到新来信或时间相同'
    : days < prefs.followupDays ? '未到跟进时间'
    : !latest ? '会话待核实' : null;
  return {
    currentStage, clarifying, lastInboundAt, lastOutboundAt, lastSyncAt, followupCount: followups.length, stopped, needsReply, replyAfterCancellation,
    latestMessageId: latest?.id ?? null, readWithoutReply, daysSinceOutbound: days,
    followupReady: !reason, followupReason: reason, pendingMessage, blocked, companyMode: mode, interviewExcluded,
  };
}

export function enrichPipeline(db, rows, threads, override = {}) {
  const prefs = effectivePrefs(db, override);
  const savedPrefs = override.maxFollowups != null || override.followupDays != null ? effectivePrefs(db) : prefs;
  const time = Date.now();
  const lookup = db.prepare('SELECT body FROM jobs WHERE platform=? AND job_id=?');
  const seen = new Set();
  for (const entry of rows) {
    const key = threadKey(entry);
    const saved = entry.jobId && lookup.get(entry.platform, entry.jobId);
    const job = saved ? JSON.parse(saved.body) : null;
    const meta = chatMetadata(db,entry);
    entry.title ??= job?.title ?? meta.title ?? null;
    entry.company ??= job?.company ?? meta.company ?? null;
    entry.recruiter ??= meta.recruiter ?? null;
    entry.jobUrl ??= job?.url ?? null;
    Object.assign(entry, threadFacts(db, threads.get(key), entry, job, prefs, time, savedPrefs));
    if (entry.threadId && seen.has(key)) {
      entry.needsReply = false;
      entry.followupReady = false;
      entry.followupReason = '同一会话已列出';
    }
    if (entry.threadId) seen.add(key);
  }
  // An unsent conversation is still a candidate. Use the same current
  // exclusions as the job list, without reclassifying prior deliveries.
  const unsent=rows.filter(r=>r.followupReady && r.jobId && !r.applied && !r.resumeSent);
  if (unsent.length) {
    const key=(platform,id)=>JSON.stringify([platform,id]);
    const jobs=listJobs(db,null,override,unsent.map(r=>r.jobId));
    const excluded=new Map(jobs.filter(j=>j.applicationCheck.status==='excluded')
      .map(j=>[key(j.platform,j.id),j.applicationCheck.reason]));
    for (const row of unsent) {
      const id=key(row.platform,row.jobId);
      if (!excluded.has(id)) continue;
      row.followupReady=false;
      row.followupReason=excluded.get(id) || '岗位不符合求职条件';
    }
  }
  return rows;
}
