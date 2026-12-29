import { chinaDate, historyKinds, webUrl } from './core.mjs';

// A reservation can predate both a receipt and the first conversation.
export function pendingForJob(db,platform,account,jobId,excludeId) {
  return db.prepare(`SELECT id,body,status,evidence FROM actions
    WHERE platform=? AND account=? AND status='pending' AND id<>?
    AND ((kind='apply' AND target=?) OR json_extract(body,'$.jobId')=?) ORDER BY id DESC LIMIT 1`)
    .get(platform,account,excludeId ?? 0,jobId,jobId);
}

export function listActions(db, platform, account, jobIds, {pendingOnly = false} = {}) {
  const ids = JSON.stringify(jobIds);
  return db?.prepare(`
    SELECT id, body, status, evidence, created_at, updated_at FROM actions
    WHERE (? IS NULL OR platform = ?) AND (? IS NULL OR account = ?)
    ${pendingOnly ? "AND status='pending'" : ''}
    AND (? = '[]' OR (kind = 'apply' AND target IN (SELECT value FROM json_each(?)))
    OR json_extract(body, '$.jobId') IN (SELECT value FROM json_each(?)))
    ORDER BY id DESC
  `).all(platform ?? null, platform ?? null, account ?? null, account ?? null, ids, ids, ids)
    .map(row => ({ ...row, body: JSON.parse(row.body) })) ?? [];
}

// Keep the board and the CLI consistent without copying private action payloads.
export function actionRecovery(action) {
  if (action.verifyOnly) return {
    stage:'restored',label:'恢复后待核实',attemptedAt:action.confirmedAt ?? action.dispatchedAt ?? null,
    hint:'备份可能早于最后一次操作。请核对平台历史，不能按备份重新点击。',
  };
  if (!action.dispatchedAt) return {
    stage:'reserved', label:'已登记，待核实', attemptedAt:null,
    hint:'未记录点击。先核对原页面和执行进度，确认无人执行且确实未点击后，才能结束这次登记。',
  };
  if (action.kind === 'resume_sent' && !action.confirmedAt) return {
    stage:'attachment', label:'附件待确认', attemptedAt:action.dispatchedAt,
    hint:'已尝试打开附件确认框。核对原会话的附件记录和当前弹窗，不要重复点击「发简历」。',
  };
  const check = {
    apply:'原岗位的投递记录', contact:'原岗位对应会话的首条招呼',
    message:'原会话的发信记录', resume_sent:'原会话的附件发送记录',
  }[action.kind];
  return { stage:'attempted', label:'已尝试，待核实', attemptedAt:action.confirmedAt ?? action.dispatchedAt,
    hint:'只核对' + check + '。未找到回执时保留待核实，不要重复发送。' };
}

// Opening a chat can be verified from either the job or its conversation.
const conversationKinds = ['contact','message','resume_sent'];
export function hasPendingConversation(db, platform, account) {
  return !!db.prepare(`SELECT 1 FROM actions WHERE platform=? AND account=? AND status='pending'
    AND kind IN (SELECT value FROM json_each(?)) LIMIT 1`).get(platform,account,JSON.stringify(conversationKinds));
}

export function pendingActions(db, {platform, account, job, thread} = {}, context) {
  if (context?.run.reviewId) throw new Error('单条确认只核对 review-item 指定的目标');
  const items = [];
  for (const {id, body:action, created_at:createdAt} of listActions(db,platform,account,job ?? [],{pendingOnly:true})) {
    const {kind} = action;
    const jobAction = kind === 'apply' || kind === 'contact';
    const threadId = jobAction ? null : action.target;
    if (thread && thread !== threadId) continue;
    if (context) {
      const {tasks,platforms} = context.scope;
      if (!platforms.includes(action.platform) || context.plan.accounts[action.platform] !== action.account) continue;
      const inScope = (tasks.includes('jobs') && jobAction) || (tasks.includes('messages') && conversationKinds.includes(kind));
      if (!inScope) continue;
    }
    items.push({ id, actionUid:action.actionUid, platform:action.platform, account:action.account, kind, createdAt,
      jobId:kind === 'apply' ? action.target : action.jobId ?? null, threadId, ...actionRecovery(action) });
  }
  return items;
}

export function threadLinks(db) {
  return db.prepare(`
    SELECT json_extract(body, '$.threadUrl') AS url FROM messages
    WHERE platform = ? AND account = ? AND thread = ? AND json_type(body, '$.threadUrl') = 'text'
    ORDER BY rowid DESC LIMIT 1
  `);
}

export function listHistory(db, platform, account, jobIds, kind) {
  if (!db) return [];
  const lookup = db.prepare('SELECT body FROM jobs WHERE platform = ? AND job_id = ?');
  const threadLookup = threadLinks(db);
  const events = [];
  for (const row of listActions(db, platform, account, jobIds)) {
    const action = row.body;
    if (row.status !== 'verified' || !historyKinds.includes(action.kind)) continue;
    if (kind && action.kind !== kind) continue;
    const jobId = action.kind === 'apply' ? action.target : action.jobId ?? null;
    const threadId = action.kind === 'apply' ? action.threadId ?? null : action.target;
    const savedJob = jobId ? lookup.get(action.platform, jobId) : null;
    const snapshot = action.job ?? {};
    const currentJob = savedJob ? JSON.parse(savedJob.body) : {};
    const company = action.company ?? snapshot.company;
    const linkedJob = company && currentJob.company && company !== currentJob.company ? {} : currentJob;
    const savedThreadUrl = threadId
      ? threadLookup.get(action.platform, action.account, threadId)?.url
      : null;
    events.push({
      id: row.id,
      kind: action.kind,
      platform: action.platform,
      account: action.account,
      jobId,
      threadId,
      company: company ?? linkedJob.company ?? null,
      title: action.title ?? snapshot.title ?? linkedJob.title ?? null,
      recruiter: action.recruiter ?? null,
      eventDate: action.eventDate ?? null,
      eventAt: action.eventAt ?? null,
      dateLabel: action.dateLabel ?? null,
      replyCheck: action.replyCheck ?? null,
      recordedAt: row.created_at,
      jobUrl: webUrl(action.jobUrl) ?? webUrl(snapshot.url) ?? webUrl(linkedJob.url),
      companyUrl: webUrl(action.companyUrl) ?? webUrl(snapshot.companyProfile?.url) ?? webUrl(linkedJob.companyProfile?.url),
      threadUrl: webUrl(action.threadUrl) ?? webUrl(savedThreadUrl),
      sourceUrl: webUrl(action.sourceUrl),
      evidence: row.evidence,
    });
  }
  return events.sort((left, right) => (right.eventDate ?? '').localeCompare(left.eventDate ?? '')
    || (right.eventAt ?? '').localeCompare(left.eventAt ?? ''));
}

export function listProgress(db, platform, account, jobIds, { kind, replyStatus, company }) {
  if (!db) return [];
  const history = listHistory(db, platform, account, jobIds, kind);
  if (!history.length) return [];
  // Compute the latest times once per account. A known thread must never pick up
  // another recruiter's reply simply because the messages share a job ID.
  const key = (row, id) => JSON.stringify([row.platform, row.account, id]);
  const params = [platform ?? null, platform ?? null, account ?? null, account ?? null];
  const scope = '(? IS NULL OR platform=?) AND (? IS NULL OR account=?)';
  const byThread = new Map(), byJob = new Map();
  const messages = db.prepare(`
    SELECT platform, account, thread, json_extract(body,'$.jobId') AS jobId,
           json_extract(body,'$.direction') AS direction, max(sent_at) AS at
    FROM messages WHERE ${scope} AND sent_at <> ''
    GROUP BY platform, account, thread, jobId, direction
  `);
  function observe(index, id, row) {
    if (id == null) return;
    const k = key(row, id);
    const times = index.get(k) ?? {};
    if (row.at > (times[row.direction] ?? '')) times[row.direction] = row.at;
    index.set(k, times);
  }
  for (const row of messages.iterate(...params)) {
    if (!['incoming','outgoing'].includes(row.direction)) continue;
    observe(byThread, row.thread, row);
    observe(byJob, row.jobId, row);
  }
  const threadSend = new Map();
  const sent = db.prepare(`
    SELECT platform, account, target, max(json_extract(body, '$.eventAt')) AS at
    FROM actions WHERE ${scope} AND status='verified' AND kind IN ('contact','resume_sent','message')
    GROUP BY platform, account, target
  `);
  for (const row of sent.iterate(...params)) threadSend.set(key(row, row.target), row.at);
  const events = [];
  for (const event of history) {
    if (company && !event.company?.toLowerCase().includes(company.toLowerCase())) continue;
    const times = event.threadId ? byThread.get(key(event, event.threadId)) : byJob.get(key(event, event.jobId));
    const { incoming: receivedAt = null, outgoing: outboundAt = null } = times ?? {};
    const replyFollowsEvent = receivedAt && (event.eventAt
      ? receivedAt > event.eventAt
      : event.eventDate && chinaDate.format(new Date(receivedAt)) > event.eventDate);
    const check = event.replyCheck;
    const checkAnchor = check?.replyAt ?? check?.checkedAt;
    const checkFollowsEvent = checkAnchor && (event.eventAt
      ? checkAnchor >= event.eventAt
      : !event.eventDate || chinaDate.format(new Date(checkAnchor)) >= event.eventDate);
    const observed = checkFollowsEvent ? check : null;
    const status = replyFollowsEvent ? 'replied' : observed?.status ?? 'unchecked';
    if (replyStatus && replyStatus !== status) continue;

    const observedReplyAt = observed?.replyAt ?? null;
    const replyAt = replyFollowsEvent && receivedAt > (observedReplyAt ?? '') ? receivedAt : observedReplyAt;
    const actionSentAt = event.threadId ? threadSend.get(key(event, event.threadId)) : null;
    const lastOutboundAt = actionSentAt && actionSentAt > (outboundAt ?? '') ? actionSentAt : outboundAt;
    events.push({
      ...event, replyStatus: status, replyAt, replyCheckedAt: observed?.checkedAt ?? null, lastOutboundAt,
    });
  }
  return events;
}
