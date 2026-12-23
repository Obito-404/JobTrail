import { accessStep } from './access/browser.mjs';
import { DatabaseSync } from 'node:sqlite';
import { chinaDate, openStore, requiredString } from './core.mjs';
import { listMessages } from './messages.mjs';
import { listActions } from './history.mjs';
import { listPipeline } from './progress.mjs';
import { saveChat } from './chats.mjs';
import { collectBossChats } from './boss-chat.mjs';
import { recordSync } from './repair.mjs';

// Keep short time separators as labels. A month/day can only be resolved for a
// confirmed 30-day view, across New Year if needed. Never date an entire group
// from the timestamp displayed above its first bubble.
export function bossTime(label, observedAt) {
  const match = /^(今天|昨天|\d{1,2}-\d{1,2})\s+(\d{1,2}):(\d{2})$/.exec(label ?? '');
  if (!match) return null;
  const date = new Date(observedAt);
  const today = chinaDate.format(date);
  let day;
  if (match[1]==='今天') day=today;
  else if (match[1]==='昨天') day=chinaDate.format(new Date(+date-86400000));
  else {
    const md = match[1].split('-').map(n=>n.padStart(2,'0')).join('-');
    const year = Number(today.slice(0,4)) - Number(md>today.slice(5));
    day = year+'-'+md;
  }
  const time = new Date(day+'T'+match[2].padStart(2,'0')+':'+match[3]+':00+08:00');
  return Number.isFinite(+time) && chinaDate.format(time)===day && time<=date && date-time<=31*86400000
    ? time.toISOString() : null;
}

function add(map, key, value) {
  if (!map.has(key)) map.set(key,new Set());
  map.get(key).add(value);
}

export function bossImporter(db, account) {
  requiredString(account,'BOSS 已核实账号');
  const native = new Map(), outgoing = new Map(), links = new Map();
  const index = msg => {
    if (msg.sourceId || /^\d{10,}$/.test(msg.id)) add(native,msg.sourceId ?? msg.id,msg.threadId);
    if (msg.direction==='outgoing' && msg.text?.length>=35) add(outgoing,msg.text,msg.threadId);
    if (msg.jobId) add(links,msg.threadId,msg.jobId);
  };
  for (const msg of listMessages(db,'boss',account,null,true)) index(msg);
  for (const {status,body:a} of listActions(db,'boss',account,[])) {
    if (status==='verified' && a.kind==='message') index({...a,threadId:a.target,direction:'outgoing'});
  }
  const rows = listPipeline(db,'boss',account,[],{includeUnlinked:true});
  for (const row of rows) if (row.jobId && row.threadId) add(links,row.threadId,row.jobId);
  const seen = new Set();
  return item => {
    const hits = new Set(item.messages.flatMap(m=>[...(native.get(m.id) ?? [])]));
    if (hits.size>1) return {skip:'multiple-threads'};
    let threadId = [...hits][0];
    if (!threadId) {
      // Never link on a generic greeting, a person's name or a company alone.
      const candidates = new Set(item.messages.filter(m=>m.direction==='outgoing')
        .flatMap(m=>[...(outgoing.get(m.text) ?? [])]));
      if (candidates.size===1) {
        const [candidate] = candidates;
        const matches = rows.filter(r=>r.threadId===candidate);
        const legacy = candidate === item.company+'·'+item.recruiter || candidate === item.recruiter+'·'+item.company;
        if (legacy || matches.some(r=>item.title && r.title===item.title && r.recruiter===item.recruiter)) threadId=candidate;
      }
    }
    threadId ??= 'boss-visible:'+item.messages[0].id;
    if (seen.has(threadId)) return {skip:'duplicate-thread'};
    const jobs = links.get(threadId);
    const jobId = jobs?.size===1 ? [...jobs][0] : undefined;
    const messages = item.messages.map(m=>({...m,sentAt:bossTime(m.dateLabel,item.observedAt)}));
    const result = saveChat(db,{ platform:'boss',account,threadId,jobId, nativeIds:true,
      company:item.company, recruiter:item.recruiter, title:item.title || undefined, dateLabel:item.dateLabel,
      observedAt:item.observedAt, coverage:item.partial?'partial':'visible', messages });
    if (result.stale) return {skip:'stale'};
    seen.add(threadId);
    for (const m of messages) index({...m,threadId});
    return result;
  };
}

export async function syncBossChats(page, {directory,account,...options}) {
  const db=openStore(DatabaseSync,directory,true);
  try {
    const save=bossImporter(db,account);
    let added=0,partial=0;
    const result=await collectBossChats(page,options,item=>{
      const status=save(item);
      added+=status.added ?? 0;
      if (item.partial) partial++;
      return status;
    },()=>accessStep(db,options.runId,'boss'));
    const complete = result.start===0 && result.endLoaded && result.next===result.total
      && (!result.stop || result.stop==='end') && !partial && !result.skipped.length;
    recordSync(db,{ platform:'boss',account,scope:'messages',checkedAt:new Date().toISOString(),
      status:['blocked','limited'].includes(result.stop)?result.stop:complete?'complete':'partial',
      note:'已读会话从第 '+(result.start+1)+' 个开始，读取 '+result.saved+' 个，新增 '+added+' 条，部分记录 '+partial+' 个，跳过 '+result.skipped.length+' 个' },options.runId);
    return {...result,added,partial};
  } finally { db.close(); }
}
