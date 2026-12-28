import { chinaDate, choice, linkedMetadata, platformId, requiredString, saveSetting, timestamp, transaction } from './core.mjs';
import { archiveKey, chatKey, chatMetadata, listMessages, writeMessages } from './messages.mjs';
import { listDrafts } from './drafts.mjs';
import { listActions } from './history.mjs';
import { listPipeline } from './progress.mjs';
import { recordActivity } from './scheduler/activity.mjs';

const clean = text => text?.trim().replace(/\s+/gu,' ');
const moment = msg => msg.sentAt?.slice(0,16);
function sameBubble(a,b) {
  return a.direction === b.direction && clean(a.text) === clean(b.text)
    && (!a.sentAt || !b.sentAt || moment(a) === moment(b));
}

// Keep the local identifier when an old manually recorded bubble gains a native
// ID. Pending operations, reply anchors and handled flags may reference it.
export function saveChat(db, input, runId) {
  const identity = {platform:platformId(input.platform),account:requiredString(input.account,'平台账号'),
    threadId:requiredString(input.threadId,'会话 ID')};
  const observedAt = input.observedAt ? timestamp(input.observedAt,'会话核对时间') : new Date().toISOString();
  const coverage = choice(input.coverage ?? 'partial', ['visible','partial','earlier'], '会话范围');
  if (!Array.isArray(input.messages) || !input.messages.length) throw new Error('没有可核实的会话消息');
  return transaction(db, () => {
    const previous = chatMetadata(db,identity);
    const old = listMessages(db,identity.platform,identity.account,identity.threadId,true);
    if (previous.observedAt > observedAt || old.some(m=>m.observedAt > observedAt)) {
      return { seen:input.messages.length,added:0,incomingAdded:0,stale:true };
    }
    const byId = new Map(old.flatMap(m => [[m.id,m],...(m.sourceId ? [[m.sourceId,m]] : [])]));
    const seen = new Set();
    const aliases = new Map();
    const batch = input.messages.map(raw => {
      const id = requiredString(raw.id, '网页消息 ID');
      let saved = byId.get(id);
      if (!saved && input.nativeIds === true) {
        const candidates = old.filter(m=>!m.sourceId && !/^\d{10,}$/.test(m.id) && sameBubble(m,raw));
        if (candidates.length === 1 && input.messages.filter(m=>sameBubble(m,raw)).length===1) {
          saved = candidates[0];
          aliases.set(saved.id,id);
        }
      }
      const key = saved?.id ?? id;
      if (input.nativeIds === true && !saved && !/^\d{10,}$/.test(id)) aliases.set(key,id);
      if (seen.has(key)) throw new Error('同一批次出现重复的消息 ID');
      seen.add(key);
      return { ...raw, ...identity, id:key, observedAt, jobId:raw.jobId ?? input.jobId ?? saved?.jobId,
        threadUrl:input.threadUrl ?? raw.threadUrl };
    });
    const remaining = old.filter(m=>!seen.has(m.id));
    if (coverage === 'earlier' && (!old.length || !input.beforeId || byId.get(input.beforeId)?.id !== old[0].id)) {
      throw new Error('请用当前最早一条消息的 ID 定位更早的历史');
    }
    const order = coverage === 'earlier' ? [...batch.filter(m=>!byId.has(m.id)),...old] : [...remaining,...batch];
    const result = writeMessages(db,batch,true);
    const update = db.prepare(`UPDATE messages SET body=json_set(body,'$.sequence',?)
      WHERE platform=? AND account=? AND thread=? AND message_id=?`);
    const link = db.prepare(`UPDATE messages SET body=json_set(body,'$.sourceId',?)
      WHERE platform=? AND account=? AND thread=? AND message_id=?`);
    order.forEach((m,i)=>{
      const row = [identity.platform,identity.account,identity.threadId,m.id];
      update.run(i,...row);
      if (aliases.has(m.id)) link.run(aliases.get(m.id),...row);
    });
    const metadata = { ...previous,...linkedMetadata(input),observedAt,
      coverage:coverage === 'earlier' ? previous.coverage ?? 'partial' : coverage };
    if (input.jobId) metadata.jobId=requiredString(input.jobId,'岗位 ID');
    if (coverage !== 'earlier') {
      if (input.dateLabel) metadata.dateLabel=requiredString(input.dateLabel,'会话时间原文');
      else delete metadata.dateLabel;
      metadata.listObservedAt = observedAt;
    }
    saveSetting(db,archiveKey(identity),metadata);
    recordActivity(db,runId,'messages',identity.platform,result);
    const systemAdded=batch.filter(m=>m.direction==='system' && !byId.has(m.id)).length;
    return { ...result, outgoingAdded:result.added-result.incomingAdded-systemAdded, systemAdded,
      total:order.length,coverage:metadata.coverage };
  });
}

function includeVerified(thread, actions) {
  const used = new Set();
  for (const row of actions) {
    const a = row.body;
    const bubble = { id:'verified:'+row.id, direction:'outgoing', text:a.text, sentAt:a.eventAt ?? null,
      dateLabel:a.eventDate ?? a.dateLabel ?? null, source:'verified' };
    const match = thread.messages.find(m => !used.has(m.id) && m.source !== 'verified' && sameBubble(m,bubble)
      && (!a.eventDate || !m.sentAt || chinaDate.format(new Date(m.sentAt)) === a.eventDate));
    if (match) {
      used.add(match.id);
      match.sentAt ??= bubble.sentAt;
      match.dateLabel ??= bubble.dateLabel;
      if (a.variant) match.variant=a.variant;
      continue;
    }
    if (a.variant) bubble.variant=a.variant;
    const index = bubble.sentAt ? thread.messages.findIndex(m=>m.sentAt > bubble.sentAt) : -1;
    thread.messages.splice(index < 0 ? thread.messages.length : index,0,bubble);
  }
}

// Look up the opaque dashboard key without deserializing unrelated transcripts
// or recalculating the entire job pipeline on each switch of conversation.
export function chatTranscript(db, key) {
  if (!db || !/^[0-9a-f]{64}$/.test(key)) return null;
  const identities = db.prepare(`
    SELECT platform, account, thread AS threadId FROM messages
    UNION SELECT platform, account, target FROM actions
      WHERE kind IN ('message','contact') AND status='verified' AND json_extract(body,'$.text') IS NOT NULL
  `);
  for (const identity of identities.iterate()) {
    if (chatKey(identity) !== key) continue;
    const {platform,account,threadId}=identity;
    const messages=listMessages(db,platform,account,threadId,true);
    const actions=db.prepare(`SELECT id,body FROM actions
      WHERE kind IN ('message','contact') AND status='verified' AND platform=? AND account=? AND target=? ORDER BY id`)
      .all(platform,account,threadId).map(row=>({id:row.id,body:JSON.parse(row.body)})).filter(row=>row.body.text);
    includeVerified({messages},actions);
    return messages;
  }
  return null;
}

// A date in the contact list can sort the thread even if the last bubble has
// no timestamp. It must never become a message time or a follow-up deadline.
function lastDay(thread, last, meta) {
  if (last.sentAt) return chinaDate.format(new Date(last.sentAt));
  if (/^\d{4}-\d\d-\d\d$/.test(last.dateLabel)) return last.dateLabel;
  if (thread.platform!=='boss' || !meta.observedAt || last.observedAt > meta.observedAt) return null;
  const observed = new Date(meta.listObservedAt ?? meta.observedAt);
  if (meta.dateLabel==='昨天') return chinaDate.format(new Date(+observed-86400000));
  const parts = /^(\d{1,2})月(\d{1,2})日$/.exec(meta.dateLabel);
  if (!parts) return null;
  const today = chinaDate.format(observed);
  const md = parts[1].padStart(2,'0')+'-'+parts[2].padStart(2,'0');
  const day = (Number(today.slice(0,4))-Number(md>today.slice(5)))+'-'+md;
  const age = Date.parse(today)-Date.parse(day);
  return age>=0 && age<=31*86400000 && new Date(day).toISOString().startsWith(day) ? day : null;
}

const localTime = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',timeStyle:'medium'});
function directoryOrder(item) {
  if (item.lastDay) return item.lastDay+' '+(item.lastAt ? localTime.format(new Date(item.lastAt)) : '');
  // Time-only entries stay labelled as on the page. Their relative position
  // in the list is an ordering hint only, never a confirmed send date.
  if (item.observedAt && /^\d{1,2}:\d{2}$/.test(item.dateLabel)) {
    return chinaDate.format(new Date(item.observedAt))+' '+item.dateLabel.padStart(5,'0');
  }
  return '';
}

// Reading archived sends must not create an incoming message, a new application
// or a follow-up opportunity in the live pipeline.
export function chats(db, platform, account, threadId) {
  if (!db) return [];
  const groups = new Map();
  function group(item) {
    const key = chatKey(item);
    if (!groups.has(key)) groups.set(key,{ key,platform:item.platform,account:item.account,
      threadId:item.threadId,messages:[],actions:[] });
    return groups.get(key);
  }
  for (const msg of listMessages(db,platform,account,threadId,true)) group(msg).messages.push(msg);
  const actions = listActions(db,platform,account,[]);
  for (const draft of listDrafts(db,platform,account,threadId,actions)) {
    const thread = group(draft);
    thread.draftCount = (thread.draftCount ?? 0) + 1;
  }
  for (const row of actions.reverse()) {
    const a=row.body;
    if (row.status !== 'verified' || !['message','contact'].includes(a.kind) || !a.text || (threadId && threadId!==a.target)) continue;
    group({...a,threadId:a.target}).actions.push(row);
  }
  const pipeline = listPipeline(db,platform,account,[],{includeUnlinked:true,thread:threadId});
  const progress = new Map(pipeline.filter(row=>row.threadId).map(row=>[chatKey(row),row]));
  const lookup = db.prepare('SELECT body FROM jobs WHERE platform=? AND job_id=?');
  return [...groups.values()].map(thread=>{
    const meta=chatMetadata(db,thread);
    const row=progress.get(thread.key);
    const jobId=meta.jobId ?? row?.jobId ?? thread.messages.findLast(m=>m.jobId)?.jobId ?? thread.actions.at(-1)?.body.jobId;
    const job=jobId && lookup.get(thread.platform,jobId);
    const listing=job && JSON.parse(job.body);
    includeVerified(thread,thread.actions);
    delete thread.actions;
    const outgoing=thread.messages.filter(m=>m.direction==='outgoing').length;
    const system=thread.messages.filter(m=>m.direction==='system').length;
    const last=thread.messages.at(-1) ?? {};
    const company=row?.company ?? listing?.company ?? meta.company;
    return { ...thread, jobId, company, chatCompany:meta.company!==company ? meta.company : undefined,
      title:row?.title ?? listing?.title ?? meta.title, recruiter:meta.recruiter ?? row?.recruiter,
      coverage:meta.coverage ?? 'partial', observedAt:meta.observedAt ?? last.observedAt,
      count:thread.messages.length, outgoing, system, incoming:thread.messages.length-outgoing-system,
      lastAt:last.sentAt, lastDay:lastDay(thread,last,meta), dateLabel:last.dateLabel ?? meta.dateLabel, needsReply:!!row?.needsReply,
      unlinkedReview:Boolean(row?.messageOnly && row.needsReply) };
  }).sort((a,b)=>directoryOrder(b).localeCompare(directoryOrder(a)) ||
    (b.observedAt ?? '').localeCompare(a.observedAt ?? ''));
}
