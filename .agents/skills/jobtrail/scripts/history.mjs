import { chinaDate, historyKinds, webUrl } from './core.mjs';

// A reservation can predate both a receipt and the first conversation.
export function pendingForJob(db,platform,account,jobId,excludeId) {
  return db.prepare(`SELECT id,status,evidence FROM actions
    WHERE platform=? AND account=? AND status='pending' AND id<>?
    AND ((kind='apply' AND target=?) OR json_extract(body,'$.jobId')=?) ORDER BY id DESC LIMIT 1`)
    .get(platform,account,excludeId ?? 0,jobId,jobId);
}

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
