import { randomUUID } from 'node:crypto';
import { recordActivity } from './scheduler/activity.mjs';
import { calendarDate, choice, employerKey, linkedMetadata, requiredString, saveSetting, timestamp, transaction } from './core.mjs';
import { assertActiveAccount } from './profile.mjs';
import { interviewStatuses, interviewTarget, interviewTargets, readInterviews } from './interviews.mjs';
import { listPipeline, upsertJobProgress } from './progress.mjs';
import { publicJobUrl } from './job-links.mjs';
import { listMessages } from './messages.mjs';

// Runs in the already opened BOSS personal-center interview tab. Read its
// rendered cards without opening conversations or changing any platform state.
export function readBossInterviewPage() {
  const text = (node, selector) => node.querySelector(selector)?.innerText?.trim() ?? '';
  const url = new URL(location.href);
  const active = url.hostname === 'www.zhipin.com' && url.pathname === '/web/geek/recommend' && url.searchParams.get('tab') === '3';
  const cards = active ? [...document.querySelectorAll('.info-primary-interview')] : [];
  const rows = [];
  let skipped = 0;
  for (const card of cards) {
    const href = card.querySelector('a.name[href]')?.href;
    const path = href && new URL(href).pathname;
    const jobId = path?.match(/^\/job_detail\/([\w-]+)\.html$/)?.[1];
    const title = text(card, '.job-name-text');
    const company = text(card, '.info-company-name-row-2');
    const timeText = text(card, '.interview-info-row-1');
    const match = timeText.match(/(\d{4})\.(\d{2})\.(\d{2})\s+(\d{2}:\d{2})/);
    const label = [...card.querySelectorAll('[class*="info-process-"]')].map(node=>node.innerText.trim()).filter(Boolean).join(' ');
    const status = !label || /已接受|已确认/.test(label) ? 'arranged'
      : /取消/.test(label) ? 'cancelled' : /超时|未接受|已拒绝/.test(label) ? 'expired' : 'unknown';
    if (!jobId || !title || !company || !match || status === 'unknown') { skipped++; continue; }
    const date = `${match[1]}-${match[2]}-${match[3]}`;
    const place = text(card, '.interview-info-row-2').replace(/^面试地点[：:]\s*/, '');
    const recruiter = card.closest('.item-content')?.querySelector('.info-header span')?.innerText?.trim() || '';
    const mode = card.querySelector('.icon-meeting-type-video') ? '视频面试' : '方式待确认';
    rows.push({ jobId, jobUrl: new URL(path,url.origin).href, title, company, date, time: match[4], place, recruiter, mode, status,
      evidence: `${timeText}${label ? ' · ' + label : ''}` });
  }
  const body=document.body.innerText;
  const historical=active && /以下是历史数据/.test(body)
    ? [...document.querySelectorAll('.item-content .info-primary-noninterview')].filter(n=>n.getClientRects().length).length : 0;
  const zeroCurrent=/面试\s*0(?!\d)/.test(body) && historical>0;
  return { active, rows, skipped, historical, observed: cards.length,
    empty: active && !cards.length && (zeroCurrent || /暂无面试|没有面试|暂无相关记录/.test(body)),
    sourceUrl: `${url.origin}${url.pathname}?tab=3&page=${url.searchParams.get('page') ?? '1'}` };
}

function observation(input, account, checkedAt, sourceUrl) {
  const jobId = requiredString(input.jobId, 'BOSS 岗位 ID');
  const jobUrl = publicJobUrl(input.jobUrl, 'boss', jobId);
  if (!jobUrl) throw new Error('面试岗位链接与岗位 ID 不一致');
  const date = calendarDate(input.date, '面试日期');
  const time = requiredString(input.time, '面试时间');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('面试时间格式无效');
  return { platform:'boss', account, jobId, jobUrl, company:requiredString(input.company,'公司名称'),
    title:requiredString(input.title,'岗位名称'), date, time, place:String(input.place ?? '').trim().slice(0,300),
    recruiter:String(input.recruiter ?? '').trim(), mode:choice(input.mode ?? '方式待确认',['方式待确认','视频面试','现场面试','电话面试'],'面试方式'),
    status:choice(input.status,['arranged','cancelled','expired'],'平台面试状态'), checkedAt, sourceUrl,
    evidence:requiredString(input.evidence,'面试核对依据') };
}

const slotKey = row => JSON.stringify([row.platform,row.account,row.jobId,row.date,row.time]);
const slotTime = row => Date.parse(`${row.date}T${row.time}:00+08:00`);
const compareSlots = (a,b) => slotTime(a)-slotTime(b);
const sameJob = (a,b) => employerKey(a.company) === employerKey(b.company) && employerKey(a.title) === employerKey(b.title);

function currentAppointment(slots, checkedAt) {
  const arranged = slots.filter(row=>row.status==='arranged');
  const future = arranged.filter(row=>slotTime(row)>=Date.parse(checkedAt));
  const row = future[0] ?? slots.at(-1);
  const status = row.status==='arranged' ? (slotTime(row)>=Date.parse(checkedAt) ? 'scheduled' : 'needs_review') : row.status;
  return { row, status };
}

function fillRound(round, appointment) {
  if (round.date && round.date!==appointment.date || round.time && round.time!==appointment.time) return round;
  return { ...round, date:round.date||appointment.date, time:round.time||appointment.time,
    ...(round.place || appointment.place ? {place:round.place||appointment.place} : {}),
    ...(round.mode && round.mode!=='方式待确认' ? {mode:round.mode} : {mode:appointment.mode}) };
}

// The model may supply an explicit conclusion from an already synchronized
// conversation. Require actual messages attached to the same account/job and
// never replace a user's manually recorded outcome with an inferred one.
function chatFinding(db, account, job, checks, checkedAt, appointment) {
  const check = checks.find(item=>item.jobId===appointment.jobId);
  if (!check) return null;
  if (!job?.threadId || check.threadId!==job.threadId || check.date!==appointment.date || check.time!==appointment.time || !Array.isArray(check.messageIds) || !check.messageIds.length) {
    throw new Error('面试聊天依据须关联同一岗位的已存会话');
  }
  const ids = [...new Set(check.messageIds)];
  const messages = listMessages(db,'boss',account,job.threadId,true).filter(m=>ids.includes(m.id));
  if (messages.length!==ids.length || messages.some(m=>m.jobId && m.jobId!==appointment.jobId)) throw new Error('面试聊天依据未保存或属于其他岗位');
  return { status:choice(check.status,interviewStatuses,'聊天核实的面试进展'), slot:slotKey(appointment), threadId:job.threadId,
    messageIds:ids, reason:requiredString(check.reason,'聊天核实依据'), checkedAt };
}

export function syncBossInterviews(db,input,runId) {
  const account=requiredString(input.account,'已核对的 BOSS 账号');
  const checkedAt=timestamp(input.checkedAt,'面试核对时间');
  const sourceUrl=requiredString(input.sourceUrl,'面试列表链接');
  const source=new URL(sourceUrl);
  if (source.origin!=='https://www.zhipin.com' || source.pathname!=='/web/geek/recommend' || source.searchParams.get('tab')!=='3') throw new Error('请提供 BOSS 面试列表来源');
  if (!Array.isArray(input.rows) || !Array.isArray(input.chatAssessments ?? [])) throw new Error('提供平台面试记录列表');
  const groups=new Map();
  for(const raw of input.rows){
    const row=observation(raw,account,checkedAt,sourceUrl);
    const slots=groups.get(row.jobId)??new Map();
    slots.set(slotKey(row),row);
    groups.set(row.jobId,slots);
  }
  return transaction(db,()=>{
    assertActiveAccount(db,'boss',account);
    const entries=readInterviews(db);
    const pipeline=listPipeline(db,'boss',account,[],{includeUnlinked:true});
    const results={observed:input.rows.length,jobs:groups.size,added:0,updated:0,unchanged:0,conflicts:[]};
    for(const [jobId, incoming] of groups){
      const sample=[...incoming.values()][0];
      const target=interviewTarget({platform:'boss',account,jobId});
      const job=pipeline.find(row=>row.jobId===jobId);
      const unlinked=pipeline.filter(row=>!row.jobId&&row.threadId&&sameJob(row,sample));
      const linked=job??(unlinked.length===1?unlinked[0]:null);
      let existing=entries.find(entry=>interviewTargets(entry).includes(target)||entry.id===linked?.interview?.id);
      const manual=entries.filter(entry=>!interviewTargets(entry).length&&sameJob(entry,sample)&&(!entry.platform||entry.platform==='boss'));
      if(!existing && manual.length===1) existing=manual[0];
      if(!existing && manual.length>1){results.conflicts.push({jobId,reason:'同名手动面试有多条，需确认关联'});continue;}
      const slots=new Map((existing?.platformAppointments??[]).map(row=>[slotKey(row),row]));
      for(const [key,row] of incoming){if(!slots.has(key)||slots.get(key).checkedAt<=checkedAt)slots.set(key,row);}
      const appointments=[...slots.values()].sort(compareSlots);
      const observedAt=appointments.map(row=>row.checkedAt).sort().at(-1);
      const current=currentAppointment(appointments,observedAt);
      const managed=!existing||existing.sourceManaged===true;
      const check=input.chatAssessments?.find(row=>row.jobId===jobId);
      const chatJob=check?.threadId===job?.threadId?job:unlinked.length===1?unlinked[0]:null;
      const chat=chatFinding(db,account,chatJob,input.chatAssessments??[],checkedAt,current.row)??existing?.chatAssessment;
      const chatStatus=chat?.slot===slotKey(current.row)&&current.row.status==='arranged'&&
        (chat.status!=='scheduled'||current.status==='scheduled')?chat.status:null;
      const status=managed?(chatStatus??current.status):existing.status;
      const nextRound={date:current.row.date,time:current.row.time,note:'',mode:current.row.mode,place:current.row.place};
      const rounds=existing?.rounds?.length ? [...existing.rounds] : [nextRound];
      if(managed) rounds[rounds.length-1]=nextRound;
      else if(current.row.status==='arranged') {
        const exact=rounds.findIndex(round=>round.date===current.row.date&&(!round.time||round.time===current.row.time));
        const index=exact>=0?exact:rounds.length===1&&!rounds[0].date?0:-1;
        if(index>=0)rounds[index]=fillRound(rounds[index],current.row);
        else if(!rounds.some(round=>round.date===current.row.date&&round.time===current.row.time)) results.conflicts.push({jobId,reason:'平台场次与手动登记日期不同，保留双方记录'});
      }
      const history=[...(existing?.history??[])];
      if(!existing && appointments.some(row=>row.status==='arranged') && status==='needs_review')history.push({status:'scheduled',at:checkedAt,round:1});
      if(status!==existing?.status) history.push({status,at:checkedAt,round:rounds.length});
      const next={...existing,id:existing?.id??randomUUID(),targets:[...new Set([...interviewTargets(existing),target])],
        platform:existing?.platform??'boss',company:existing?.company??sample.company,title:existing?.title??sample.title,city:existing?.city??null,
        status,rounds,history,platformAppointments:appointments,sourceManaged:managed,...(chat?{chatAssessment:chat}:{})};
      delete next.target;
      const oldComparable=existing&&{...existing,version:undefined,updatedAt:undefined};
      const nextComparable={...next,version:undefined,updatedAt:undefined};
      if(existing && JSON.stringify(oldComparable)===JSON.stringify(nextComparable)) results.unchanged++;
      else {
        next.version=(existing?.version??0)+1;
        next.updatedAt=[checkedAt,existing?.updatedAt].filter(Boolean).sort().at(-1);
        if(existing){entries[entries.indexOf(existing)]=next;results.updated++;}else{entries.push(next);results.added++;}
      }
      if(!job) upsertJobProgress(db,{platform:'boss',account,jobId,threadId:linked?.threadId??null,
        metadata:linkedMetadata({...sample,recruiter:sample.recruiter||null}),stage:null,read:null});
    }
    saveSetting(db,'interviews',entries);
    recordActivity(db,runId,'interviews','boss',results);
    return results;
  });
}
