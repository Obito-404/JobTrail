import { DatabaseSync } from 'node:sqlite';
import { employerKey, openStore, transaction } from '../.agents/skills/jobtrail/scripts/core.mjs';
import { listDrafts } from '../.agents/skills/jobtrail/scripts/drafts.mjs';
import { chats, chatTranscript } from '../.agents/skills/jobtrail/scripts/chats.mjs';
import { chatKey, chatMetadata } from '../.agents/skills/jobtrail/scripts/messages.mjs';
import { listPipeline, upsertJobProgress } from '../.agents/skills/jobtrail/scripts/progress.mjs';
import { saveThreadSettings } from '../.agents/skills/jobtrail/scripts/followups.mjs';
import { ProfileError } from './profile-service.mjs';
import { recordKey, messageKey } from './snapshot.mjs';

// Do not embed chat bodies, account identifiers or private chat URLs in the
// dashboard snapshot. The transcript is fetched only for the selected thread.
export function readChatDirectory(directory, key) {
  const db = openStore(DatabaseSync, directory);
  try {
    db?.exec('BEGIN');
    if (key === null) {
      return chats(db).map(({messages,account,threadId,jobId,...meta})=>meta);
    }
    const messages = chatTranscript(db,key);
    const drafts = listDrafts(db).filter(draft=>draft.key===key);
    if (!messages && !drafts.length) throw new ProfileError('本地没有这段聊天记录。请让求职助手同步该会话。',404);
    const transcript = (messages ?? []).map(({text,direction,sentAt,dateLabel,read,source,variant})=>
      ({ text,direction,sentAt,dateLabel,read,source,variant }));
    return [...transcript, ...drafts.map(({text,reason,status})=>({text,reason,status,direction:'draft'}))];
  } finally { db?.close(); }
}

// An incoming message has no application until the user chooses one. Recheck
// ownership and the latest message on save, including when two tabs are open.
function pendingChat(db, key) {
  const rows = db && listPipeline(db,null,null,[],{includeUnlinked:true});
  const thread = rows?.find(r=>r.messageOnly && r.needsReply && r.threadId && chatKey(r)===key);
  if (!thread) throw new ProfileError('会话已更新，请重新打开聊天目录。',409);
  const knownJob = thread.jobId || chatMetadata(db,thread).jobId;
  const candidates = rows.filter(r=>!r.messageOnly && !r.threadId && r.jobId &&
    r.platform===thread.platform && r.account===thread.account &&
    (!knownJob || knownJob===r.jobId) && (!thread.company || employerKey(thread.company)===employerKey(r.company)));
  return {thread,candidates};
}

export function readPendingChat(directory,key) {
  const db = openStore(DatabaseSync,directory);
  try {
    db?.exec('BEGIN');
    const {thread,candidates} = pendingChat(db,key);
    return {messageKey:messageKey(thread), choices:candidates.map(row=>({
      key:recordKey(row), company:row.company, title:row.title,
    }))};
  } finally { db?.close(); }
}

export function updatePendingChat(directory,input) {
  const db = openStore(DatabaseSync,directory,true);
  try {
    function current() {
      const result = pendingChat(db,input.key);
      if (!input.messageKey || messageKey(result.thread)!==input.messageKey) {
        throw new ProfileError('有更新的来信，请重新查看。',409);
      }
      return result;
    }
    if (input.action==='handled') {
      const {thread} = current();
      saveThreadSettings(db,{...thread,handledId:thread.latestMessageId});
      return;
    }
    if (input.action!=='link') throw new ProfileError('请选择处理方式。');
    transaction(db,()=>{
      const {thread,candidates} = current();
      const record = candidates.find(r=>recordKey(r)===input.recordKey);
      if (!record) throw new ProfileError('请选择同平台、同账号且尚未关联会话的投递。',409);
      upsertJobProgress(db,{platform:record.platform,account:record.account,
        jobId:record.jobId,threadId:thread.threadId,metadata:{}});
    });
  } finally { db.close(); }
}
