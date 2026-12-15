import { createHash } from 'node:crypto';
import { choice, platformId, requiredString, saveSetting, setting, timestamp, transaction } from './core.mjs';
import { chatMetadata, listMessages } from './messages.mjs';
import { listActions } from './history.mjs';
import { effectivePrefs } from './profile.mjs';
import { companyMode } from './listings.mjs';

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

export function conversations(db, platform, account) {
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
    const action = row.body;
    if (action.kind === 'apply' || row.status === 'failed') continue;
    get({ ...action, threadId: action.target }).actions.push({ ...action, status: row.status });
  }
  return map;
}

export function threadFacts(db, group, entry, job, prefs, time) {
  const flags = threadSettings(db, entry);
  const messages = group?.messages ?? [];
  const actions = group?.actions ?? [];
  const sent = actions.filter(item => item.status === 'verified');
  const followups = sent.filter(item => item.operation.startsWith('follow-up:'));
  const pending = actions.some(item => item.status === 'pending');
  const latest = messages.at(-1);
  const incoming = messages.findLast(msg => msg.direction === 'incoming');
  const outgoing = messages.findLast(msg => msg.direction === 'outgoing');
  const lastInboundAt = incoming?.sentAt ?? null;
  const lastOutboundAt = [entry.lastOutboundAt, outgoing?.sentAt, ...sent.map(action => action.eventAt)]
    .filter(Boolean).sort().at(-1) ?? null;
  const lastSyncAt = [flags.checkedAt, entry.stageCheckedAt, entry.readCheckedAt,
    ...messages.map(msg => msg.observedAt)].filter(Boolean).sort().at(-1) ?? null;
  const stopped = Boolean(flags.stopped);
  const mode = companyMode({ ...job, company: entry.company ?? job?.company }, prefs);
  const blocked = mode === 'blocked';
  const closed = job?.availability?.status === 'closed';
  const replied = incoming && sent.some(a => a.operation === 'reply:' + incoming.id);
  const after = lastInboundAt && lastOutboundAt && lastOutboundAt > lastInboundAt;
  const waitingOnUser = latest?.direction === 'incoming' && !after && !replied && flags.handledId !== latest.id;
  const needsReply = Boolean(waitingOnUser && entry.stage !== 'rejected' &&
    !(flags.observedId === latest.id && flags.needsReply === false));
  const readChanged = (lastInboundAt && lastInboundAt > (entry.readCheckedAt ?? ''))
    || (lastOutboundAt && lastOutboundAt > (entry.readCheckedAt ?? ''));
  const readWithoutReply = needsReply ? false : readChanged ? null : entry.readWithoutReply;
  const ambiguous = (group?.jobs.size ?? 0) > 1 || (entry.jobId && group?.jobs.size && !group.jobs.has(entry.jobId));
  const days = lastOutboundAt ? Math.floor((time - Date.parse(lastOutboundAt)) / 86400000) : null;
  const reason = !entry.threadId ? '缺少会话' : stopped ? '已停止跟进' : blocked ? '公司已屏蔽'
    : closed ? '岗位已下架' : pending ? '有待核实的发送' : ambiguous ? '会话关联多个岗位'
    : !['waiting', 'talking'].includes(entry.stage) ? '当前进展不宜跟进'
    : needsReply || latest?.direction === 'incoming' ? '最后一条是来信'
    : followups.length >= prefs.maxFollowups ? '达到跟进次数'
    : days == null || (outgoing && !outgoing.sentAt) || followups.some(f => !f.eventAt)
      ? '发信时间待核实'
    : lastInboundAt && lastInboundAt >= lastOutboundAt ? '收到新来信或时间相同'
    : days < prefs.followupDays ? '未到跟进时间'
    : !latest ? '会话待核实' : null;
  return {
    lastInboundAt, lastOutboundAt, lastSyncAt, followupCount: followups.length, stopped, needsReply,
    latestMessageId: latest?.id ?? null, readWithoutReply, daysSinceOutbound: days,
    followupReady: !reason, followupReason: reason, pendingMessage: pending, blocked, companyMode: mode,
  };
}

export function enrichPipeline(db, rows, threads, override = {}) {
  const prefs = effectivePrefs(db, override);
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
    Object.assign(entry, threadFacts(db, threads.get(key), entry, job, prefs, time));
    if (entry.threadId && seen.has(key)) {
      entry.needsReply = false;
      entry.followupReady = false;
      entry.followupReason = '同一会话已列出';
    }
    if (entry.threadId) seen.add(key);
  }
  return rows;
}
