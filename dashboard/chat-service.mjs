import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../.agents/skills/job-search/scripts/core.mjs';
import { chats, chatTranscript } from '../.agents/skills/job-search/scripts/chats.mjs';
import { ProfileError } from './profile-service.mjs';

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
    if (!messages) throw new ProfileError('本地没有这段聊天记录。请让求职助手同步该会话。',404);
    return messages.map(({text,direction,sentAt,dateLabel,read,source,variant})=>
      ({ text,direction,sentAt,dateLabel,read,source,variant }));
  } finally { db?.close(); }
}
