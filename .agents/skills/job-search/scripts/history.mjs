import { chinaDate, historyKinds, webUrl } from './core.mjs';

export function listActions(db, platform, account, jobIds) {
  const ids = JSON.stringify(jobIds);
  return db?.prepare(`
    SELECT id, body, status, evidence, created_at, updated_at FROM actions
    WHERE (? IS NULL OR platform = ?) AND (? IS NULL OR account = ?)
    AND (? = '[]' OR (kind = 'apply' AND target IN (SELECT value FROM json_each(?)))
    OR json_extract(body, '$.jobId') IN (SELECT value FROM json_each(?)))
    ORDER BY id DESC
  `).all(platform ?? null, platform ?? null, account ?? null, account ?? null, ids, ids, ids)
    .map(row => ({ ...row, body: JSON.parse(row.body) })) ?? [];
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
  const messageTimes = `
    SELECT max(CASE WHEN json_extract(body, '$.direction') = 'incoming' THEN sent_at END) AS reply_at,
           max(CASE WHEN json_extract(body, '$.direction') = 'outgoing' THEN sent_at END) AS outbound_at
    FROM messages
    WHERE platform = ? AND account = ? AND sent_at <> '' AND
  `;
  const byThread = db.prepare(messageTimes + ' thread = ?');
  const byJob = db.prepare(messageTimes + " json_extract(body, '$.jobId') = ?");
  const threadSend = db.prepare(`
    SELECT max(json_extract(body, '$.eventAt')) AS sent_at
    FROM actions WHERE platform = ? AND account = ? AND target = ? AND status = 'verified'
    AND kind IN ('contact', 'resume_sent', 'message')
  `);
  const events = [];
  for (const event of listHistory(db, platform, account, jobIds, kind)) {
    if (company && !event.company?.toLowerCase().includes(company.toLowerCase())) continue;
    const { reply_at: receivedAt, outbound_at: outboundAt } = event.threadId
      ? byThread.get(event.platform, event.account, event.threadId)
      : byJob.get(event.platform, event.account, event.jobId);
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
    const actionSentAt = event.threadId ? threadSend.get(event.platform, event.account, event.threadId).sent_at : null;
    const lastOutboundAt = actionSentAt && actionSentAt > (outboundAt ?? '') ? actionSentAt : outboundAt;
    events.push({
      ...event, replyStatus: status, replyAt, replyCheckedAt: observed?.checkedAt ?? null, lastOutboundAt,
    });
  }
  return events;
}
