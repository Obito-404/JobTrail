import { choice, platformId, requiredString, requiredWebUrl, timestamp, transaction } from './core.mjs';

export function saveMessages(db, inputs) {
  if (!Array.isArray(inputs)) throw new Error('会话消息应为列表');
  const lookup = db.prepare('SELECT body FROM messages WHERE platform = ? AND account = ? AND thread = ? AND message_id = ?');
  const write = db.prepare(`
    INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(platform, account, thread, message_id)
    DO UPDATE SET body = excluded.body, sent_at = excluded.sent_at
  `);
  return transaction(db, () => {
    let added = 0;
    let incomingAdded = 0;
    for (const input of inputs) {
      const message = {
        platform: platformId(input.platform),
        account: requiredString(input.account, '平台账号标识'),
        threadId: requiredString(input.threadId, '会话 ID'),
        id: requiredString(input.id, '消息 ID'),
        direction: choice(input.direction, ['incoming', 'outgoing'], '消息方向'),
        text: requiredString(input.text, '网页可见的消息内容'),
        sentAt: input.sentAt ? timestamp(input.sentAt, '发信时间') : null,
        observedAt: input.observedAt ? timestamp(input.observedAt, '会话同步时间') : new Date().toISOString(),
        read: typeof input.read === 'boolean' ? input.read : null,
        jobId: input.jobId ?? null,
      };
      if (input.threadUrl != null) message.threadUrl = requiredWebUrl(input.threadUrl, '原会话链接');
      const row = lookup.get(message.platform, message.account, message.threadId, message.id);
      if (row) {
        const observed = JSON.parse(row.body);
        if (observed.observedAt > message.observedAt) continue;
        if (observed.direction !== message.direction) throw new Error('消息方向与已有记录不一致');
        message.sentAt ??= observed.sentAt;
        message.read ??= observed.read;
        message.jobId ??= observed.jobId;
        if (message.threadUrl === undefined && observed.threadUrl !== undefined) message.threadUrl = observed.threadUrl;
      } else {
        added += 1;
        if (message.direction === 'incoming') incomingAdded += 1;
      }
      write.run(message.platform, message.account, message.threadId, message.id, JSON.stringify(message), message.sentAt ?? '');
    }
    return { seen: inputs.length, added, incomingAdded };
  });
}

export function listMessages(db, platform, account, thread) {
  return db?.prepare(`
    SELECT body FROM messages WHERE (? IS NULL OR platform = ?) AND (? IS NULL OR account = ?)
    AND (? IS NULL OR thread = ?)
    ORDER BY platform, account, thread,
      CASE WHEN min(sent_at) OVER (PARTITION BY platform, account, thread) <> '' THEN sent_at END,
      rowid
  `).all(platform ?? null, platform ?? null, account ?? null, account ?? null, thread ?? null, thread ?? null)
    .map(row => JSON.parse(row.body)) ?? [];
}
