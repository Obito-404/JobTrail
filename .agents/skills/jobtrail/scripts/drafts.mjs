import { createHash } from 'node:crypto';
import { platformId, requiredString, saveSetting, setting, transaction } from './core.mjs';
import { activeAccounts, assertActiveAccount } from './profile.mjs';
import { listActions } from './history.mjs';
import { chatKey, listMessages } from './messages.mjs';

// Drafts are local notes, never dispatch permissions or outgoing chat bubbles.
// Keep each distinct wording even if a later attempt uses a different reply.
const prefix = 'messageDraft:';
const identity = ({ platform, account, threadId, operation, text }) =>
  createHash('sha256').update(JSON.stringify([platform, account, threadId, operation, text])).digest('hex');

export function writeDraft(db, input, reason) {
  const draft = {
    platform: platformId(input.platform), account: requiredString(input.account, '账号'),
    threadId: requiredString(input.threadId, '会话 ID'), operation: requiredString(input.operation, '消息标识'),
    text: requiredString(input.text, '草稿正文'), reason: requiredString(reason, '未发送原因'),
  };
  if (!/^(reply|follow-up|clarify):.+/.test(draft.operation)) throw new Error('草稿需关联原会话消息');
  assertActiveAccount(db, draft.platform, draft.account);
  if (!activeAccounts(db).some(a=>a.platform===draft.platform && a.account===draft.account)) {
    throw new Error('请先核对平台账号');
  }
  const id = identity(draft);
  const previous = setting(db, prefix + id, null);
  const updatedAt = new Date().toISOString();
  saveSetting(db, prefix + id, { ...draft, id, createdAt: previous?.createdAt ?? updatedAt, updatedAt });
  return { id, saved: true };
}

export function saveDraft(db, input) {
  return transaction(db, () => writeDraft(db, input, input.reason));
}

export function listDrafts(db, platform, account, threadId, actions = listActions(db, platform, account, [])) {
  if (!db) return [];
  const drafts = new Map();
  const current = new Map(activeAccounts(db).map(a => [a.platform, a.account]));
  for (const row of db.prepare("SELECT body FROM settings WHERE name GLOB 'messageDraft:*'").iterate()) {
    const draft = JSON.parse(row.body);
    if (platform && draft.platform !== platform || account && draft.account !== account ||
        threadId && draft.threadId !== threadId) continue;
    drafts.set(draft.id, { ...draft, status: 'unsent' });
  }
  const handled = new Set();
  for (const row of actions) {
    const a = row.body;
    if (a.kind !== 'message' || !a.text || !/^(reply|follow-up|clarify):.+/.test(a.operation)
        || (threadId && a.target !== threadId)) continue;
    const entry = { platform:a.platform, account:a.account, threadId:a.target, operation:a.operation, text:a.text };
    const id = identity(entry);
    if (handled.has(id)) continue;
    handled.add(id);
    if (row.status === 'verified') {
      drafts.delete(id);
      continue;
    }
    const pending = row.status === 'pending' && (a.dispatchedAt || !row.evidence?.startsWith('点击前核对未通过：'));
    const previous = drafts.get(id);
    const reason = row.evidence || (pending ? (a.dispatchedAt ? '已尝试发送，先核实原会话' : '已登记，尚未核实发送结果') : '发送失败');
    drafts.set(id, { ...entry, id, actionId:row.id, createdAt:previous?.createdAt ?? row.created_at,
      updatedAt:row.updated_at, status:pending ? 'pending' : 'unsent',
      reason:row.status==='failed' && previous?.updatedAt > row.updated_at ? previous.reason : reason });
  }
  for (const draft of drafts.values()) {
    draft.key = chatKey(draft);
    if (draft.status === 'pending') continue;
    if (current.get(draft.platform) !== draft.account) draft.reason = '账号已变化，请重新核对。原原因：'+draft.reason;
    else {
      const latest = listMessages(db,draft.platform,draft.account,draft.threadId).at(-1);
      if (latest && draft.operation.slice(draft.operation.indexOf(':')+1) !== latest.id) {
        draft.reason = '会话已更新，请核对最新消息。原原因：' + draft.reason;
      }
    }
  }
  return [...drafts.values()].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
}
