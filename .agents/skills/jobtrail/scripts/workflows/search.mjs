import { createHash, randomUUID } from 'node:crypto';
import { nonnegativeInteger, now, platformId, requiredString, stringList, transaction } from '../core.mjs';
import { activeAccounts, currentResumeRow, effectivePrefs } from '../profile.mjs';
import { listJobs, recentDetail } from '../listings.mjs';
import { searchGroups, summarizeSearch } from '../search-report.mjs';
import { writeSearchResults } from '../round-reports.mjs';
import { runContext } from '../scheduler/authorization.mjs';
import { resolveRunId } from '../scheduler/state.mjs';

// Keep the public report format. The checkpoint holds only work still to do,
// IDs and request fingerprints, never an additional copy of job descriptions.
// Object key order can differ between CLI and browser retries. List order,
// including actual duplicate occurrences, is meaningful and stays intact.
function fingerprint(value) {
  const text=JSON.stringify(value,(_key,item)=>item && typeof item==='object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])) : item);
  return createHash('sha256').update(text).digest('hex');
}
const context = (db,id) => id ? runContext(db,id) : null;

function checkScope(run, platforms, revision) {
  if ((run?.plan.revision ?? null) !== revision || run && (run.run.reviewId ||
      !run.scope.tasks.includes('jobs') || platforms.some(p=>!run.scope.platforms.includes(p)))) {
    throw new Error('搜岗任务不在本轮计划或平台范围内');
  }
}

function basis(db, platforms, override) {
  const active = activeAccounts(db);
  const accounts = platforms.map(platform=>{
    const account = active.find(a=>a.platform===platform)?.account;
    if (!account) throw new Error('请先核对并保存 '+platform+' 的当前账号');
    return [platform,account];
  });
  const preferences = effectivePrefs(db,override);
  return { accounts, key:fingerprint([accounts,preferences,currentResumeRow(db)?.id ?? null]) };
}

export function startSearch(db, input = {}, runId) {
  runId = resolveRunId(runId);
  return transaction(db,()=>{
    const run = context(db,runId);
    if (run && input.override != null) throw new Error('自动求职只使用已保存的偏好');
    const override = input.override ?? {};
    if (typeof override!=='object' || Array.isArray(override)) throw new Error('本轮条件应为对象');
    const platforms = stringList(input.platforms ?? run?.scope.platforms ?? effectivePrefs(db,override).platforms,'平台').map(platformId);
    if (!platforms.length) throw new Error('至少选择一个搜岗平台');
    const revision = run?.plan.revision ?? null;
    checkScope(run,platforms,revision);
    const {accounts,key} = basis(db,platforms,override);
    const observed = Object.fromEntries(platforms.map(p=>[p,[]]));
    const groups = searchGroups(db,{observed,receipts:[],override});
    for (const group of groups) group.account = accounts.find(([p])=>p===group.platform)[1];
    const roundId = randomUUID();
    const time = now();
    const session = {platforms,planRevision:revision,override,key,batches:[],nextBatchId:randomUUID()};
    db.prepare('INSERT INTO search_sessions(round_id,body) VALUES(?,?)').run(roundId,JSON.stringify(session));
    db.prepare("INSERT INTO round_reports(kind,round_id,local_day,revision,updated_at,body) VALUES('search',?,?,1,?,?)")
      .run(roundId,time.localDay,time.iso,JSON.stringify(groups));
    return describe({roundId,session,groups,revision:1,day:time.localDay,updatedAt:time.iso});
  });
}

function load(db, input, runId) {
  const roundId = requiredString(input.roundId,'本轮统计 ID');
  const row = db?.prepare(`SELECT s.body,s.finished,r.body AS report,r.revision,r.local_day,r.updated_at
    FROM search_sessions s JOIN round_reports r ON r.round_id=s.round_id AND r.kind='search'
    WHERE s.round_id=?`).get(roundId);
  if (!row) throw new Error('找不到增量搜岗任务，请用 search-start 创建');
  const session = JSON.parse(row.body);
  checkScope(context(db,runId),session.platforms,session.planRevision);
  if (basis(db,session.platforms,session.override).key !== session.key) {
    throw new Error('搜岗账号、偏好或简历已变化，请另起一轮');
  }
  if (input.override != null && (runId || fingerprint(input.override)!==fingerprint(session.override))) {
    throw new Error('本轮条件已绑定，请沿用创建时的条件');
  }
  return {roundId,session,groups:JSON.parse(row.report),finished:!!row.finished,
    day:row.local_day,revision:row.revision,updatedAt:row.updated_at};
}

function describe(state,compact=false) {
  const {roundId,session,groups,finished,day,revision,updatedAt}=state;
  const {batches,nextBatchId}=session;
  const pending=batches.find(b=>b.pending.length);
  const last=batches.at(-1);
  const report=summarizeSearch(groups);
  const {exclusionReasons,reviewCategories,...counts}=report.total;
  return {
    round:{id:roundId,day,revision,updatedAt}, finished:!!finished, batches:batches.length,
    lastBatch:last && {platform:last.platform,batchId:last.id,checkpoint:last.checkpoint},
    nextBatchId:finished ? null : nextBatchId,
    remaining:batches.reduce((n,b)=>n+b.pending.length,0),
    next:pending ? {platform:pending.platform,batchId:pending.id,detailIds:pending.pending.slice(0,20)} : null,
    blockedCount:batches.reduce((n,b)=>n+b.blocked.length,0),
    ...(compact ? {total:counts} : {
      override:session.override,
      blocked:batches.flatMap(b=>b.blocked.map(item=>({platform:b.platform,batchId:b.id,...item}))),
      ...report
    })
  };
}

export function searchStatus(db,input={},runId) {
  runId=resolveRunId(runId);
  if (!db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='search_sessions'").get()) {
    if (input.roundId != null) throw new Error('找不到增量搜岗任务');
    return {open:[]};
  }
  if (input.roundId != null) {
    const state=load(db,input,runId);
    const result=describe(state);
    if (result.next) {
      // Saving a detail and submitting its assessment are separate operations.
      // Only a detail checked after this list observation can save a revisit.
      const {platform,detailIds}=result.next;
      const group=state.groups.find(g=>g.platform===platform);
      const listed=new Map(group.rows.map(row=>[row.id,Date.parse(row.observedAt)]));
      const jobs=listJobs(db,platform,state.session.override,detailIds);
      const time=Date.now();
      const saved=new Set(jobs.filter(job=>recentDetail(job,time) && Date.parse(job.detailCheckedAt)>listed.get(job.id))
        .map(job=>job.id));
      result.next.savedDetailIds=detailIds.filter(id=>saved.has(id));
      result.next.visitIds=detailIds.filter(id=>!saved.has(id));
    }
    return result;
  }
  const run=context(db,runId);
  const open=[];
  const rows=db.prepare(`SELECT s.round_id,s.body,r.updated_at FROM search_sessions s
    JOIN round_reports r ON r.round_id=s.round_id AND r.kind='search'
    WHERE s.finished=0 ORDER BY r.updated_at DESC,s.rowid DESC`);
  for (const row of rows.iterate()) {
    const {platforms,planRevision,batches}=JSON.parse(row.body);
    if (planRevision !== (run?.plan.revision ?? null)) continue;
    if (run && platforms.some(p=>!run.scope.platforms.includes(p))) continue;
    checkScope(run,platforms,planRevision);
    open.push({roundId:row.round_id,platforms,updatedAt:row.updated_at,batches:batches.length});
  }
  return {open};
}

function commit(db,state) {
  const {roundId,session,groups}=state;
  state.revision++;
  state.updatedAt=now().iso;
  db.prepare("UPDATE round_reports SET body=?,revision=?,updated_at=? WHERE kind='search' AND round_id=?")
    .run(JSON.stringify(groups),state.revision,state.updatedAt,roundId);
  db.prepare('UPDATE search_sessions SET body=? WHERE round_id=?').run(JSON.stringify(session),roundId);
  return describe(state,true);
}

function batchContext(state,input) {
  const platform=platformId(input.platform);
  const id=requiredString(input.batchId,'本批 batchId');
  const group=state.groups.find(g=>g.platform===platform);
  if (!group || (input.account != null && group.account!==input.account)) throw new Error('平台或账号不在本轮搜岗范围内');
  const batch=state.session.batches.find(b=>b.platform===platform && b.id===id);
  return {platform,id,group,batch};
}

// The list writes, receipts, report and recovery point share one SQLite
// transaction. Replaying the same page never rewrites its later details.
export function appendSearchBatch(db,input,runId,writeBatch) {
  runId=resolveRunId(runId);
  return transaction(db,()=>{
    const state=load(db,input,runId);
    const {session}=state;
    const {platform,id,group,batch}=batchContext(state,input);
    const missing=nonnegativeInteger(input.missingId ?? 0,'缺失编号数');
    const resolved=nonnegativeInteger(input.resolvedMissing ?? 0,'补齐编号数');
    const checkpoint=input.checkpoint==null ? null : requiredString(input.checkpoint,'本批位置');
    const token=fingerprint([input.account,input.jobs,missing,resolved,checkpoint]);
    if (batch) {
      if (token!==batch.token) throw new Error('该 batchId 已用于不同内容，请核对原批次');
      return {...describe(state,true),replayed:true,detailIds:batch.pending};
    }
    if (state.finished) throw new Error('搜岗任务已结束');
    const result=writeBatch(db,{...input,override:runId ? undefined : session.override},runId,group.rows);
    if (resolved>group.missingId || resolved>result.receipts.length) throw new Error('补齐编号数超过待核实或本批岗位数');
    const receipts=result.receipts.filter(r=>r.check.status!=='repeat');
    const [delta]=searchGroups(db,{observed:{[platform]:receipts.map(r=>r.id)},receipts,override:session.override});
    const observedAt=now().iso;
    group.rows.push(...delta.rows.map(row=>({...row,observedAt})));
    group.found+=result.receipts.length+missing-resolved;
    group.missingId+=missing-resolved;
    session.batches.push({platform,id,token,checkpoint,pending:result.detailIds,blocked:[],updates:[]});
    session.nextBatchId=randomUUID();
    return {...commit(db,state),detailIds:result.detailIds,ranking:result.ranking};
  });
}

export function assessSearch(db,input,runId) {
  runId=resolveRunId(runId);
  return transaction(db,()=>{
    const state=load(db,input,runId);
    const {platform,group,batch}=batchContext(state,input);
    if (!batch) throw new Error('找不到本批搜岗记录');
    const {matches=[],assessments=[],blocked=[]}=input;
    if (![matches,assessments,blocked].every(Array.isArray)) throw new Error('本批核对结果应为列表');
    const token=fingerprint([matches,assessments,blocked]);
    if (batch.updates.includes(token)) return {...describe(state,true),replayed:true};
    if (state.finished) throw new Error('搜岗任务已结束');
    const available=new Set([...batch.pending,...batch.blocked.map(b=>b.id)]);
    const items=[...matches,...assessments,...blocked];
    if (!items.length) throw new Error('请提供匹配结果或实际阻塞原因');
    for (const item of items) {
      if (!available.delete(item?.id) || (item.platform!=null && item.platform!==platform)) {
        throw new Error('只能核对本批尚未完成的唯一候选');
      }
    }
    const ids=[...matches,...assessments].map(item=>item.id);
    const stored=new Map(group.rows.map(row=>[row.id,row]));
    const receipts=ids.map(id=>{
      const row=stored.get(id);
      return {platform,id,wasNew:row.record==='added',check:{status:'detail',initial:row.initial,reasons:row.screenReasons}};
    });
    const [delta]=writeSearchResults(db,{observed:{[platform]:ids},receipts,override:state.session.override,
      matches:matches.length ? matches.map(m=>({...m,platform})) : undefined,
      assessments:assessments.map(a=>({...a,platform}))},runId);
    const observedAt=now().iso;
    for (const row of delta.rows) Object.assign(stored.get(row.id),row,{observedAt});
    batch.pending=batch.pending.filter(id=>available.has(id));
    batch.blocked=batch.blocked.filter(b=>available.has(b.id));
    for (const b of blocked) batch.blocked.push({id:b.id,reason:requiredString(b.reason,'阻塞原因')});
    batch.updates.push(token);
    return commit(db,state);
  });
}

export function finishSearch(db,input,runId) {
  runId=resolveRunId(runId);
  return transaction(db,()=>{
    const state=load(db,input,runId);
    if (state.session.batches.some(b=>b.pending.length)) throw new Error('仍有未核对岗位，请先评估或记录阻塞原因');
    db.prepare('UPDATE search_sessions SET finished=1 WHERE round_id=?').run(state.roundId);
    return describe({...state,finished:true});
  });
}
