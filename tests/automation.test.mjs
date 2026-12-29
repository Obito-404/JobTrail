import test from 'node:test';
import timers from 'node:timers/promises';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  openStore, readProfile, saveActiveAccount, savePreferences, saveResume, saveJobs, saveMatches, saveMessages,
  reserveAction, finishAction, listHistory, listPipeline, syncHistory, saveJobProgress, saveGrant, saveCompany,
  validateDispatch, listActions, pendingActions,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { automationStatus, claimRun, finishRun, runContext, saveAutomation } from '../.agents/skills/jobtrail/scripts/automation.mjs';
import { workerStatus } from '../.agents/skills/jobtrail/scripts/scheduler/launcher.mjs';
import { startWorker } from '../.agents/skills/jobtrail/scripts/scheduler/worker.mjs';
import { runDue } from '../.agents/skills/jobtrail/scripts/scheduler/runner.mjs';
import { recordSync } from '../.agents/skills/jobtrail/scripts/repair.mjs';
import { saveSearchBatch } from '../.agents/skills/jobtrail/scripts/search-batch.mjs';
import { startSearch, searchStatus, finishSearch } from '../.agents/skills/jobtrail/scripts/workflows/search.mjs';
import { searchReport } from '../.agents/skills/jobtrail/scripts/search-report.mjs';
import { dailyRoundReport, saveRoundReport } from '../.agents/skills/jobtrail/scripts/round-reports.mjs';
import { listOpportunities } from '../.agents/skills/jobtrail/scripts/lifecycle.mjs';
import { decideReview, saveReview } from '../.agents/skills/jobtrail/scripts/workflows/review.mjs';
import { adapter, normalizeCards } from '../.agents/skills/jobtrail/scripts/platforms/index.mjs';
import { probeLogins } from '../.agents/skills/jobtrail/scripts/platforms.mjs';
import { syncBossChats } from '../.agents/skills/jobtrail/scripts/boss-archive.mjs';
import { collectCandidates, collectCandidateDetail, clickReserved, sendReply } from '../.agents/skills/jobtrail/scripts/workflows/browser.mjs';
import { saveThreadSettings } from '../.agents/skills/jobtrail/scripts/followups.mjs';
import { needsAttention } from '../.agents/skills/jobtrail/scripts/workflows/incremental.mjs';
import { saveChat } from '../.agents/skills/jobtrail/scripts/chats.mjs';
import { listDrafts, saveDraft } from '../.agents/skills/jobtrail/scripts/drafts.mjs';
import { readChatDirectory } from '../dashboard/chat-service.mjs';
import { orderDetails } from '../.agents/skills/jobtrail/scripts/workflows/ranking.mjs';

import { transaction, saveSetting } from '../.agents/skills/jobtrail/scripts/core.mjs';
import { limits, resumePlatform, takeStep } from '../.agents/skills/jobtrail/scripts/scheduler/limits.mjs';
import { visitPage, accessStep, reserveForExecution, waitForDispatch } from '../.agents/skills/jobtrail/scripts/access/browser.mjs';
import { intervals, saveIntervals } from '../.agents/skills/jobtrail/scripts/access/intervals.mjs';
import { syncBossInterviews } from '../.agents/skills/jobtrail/scripts/boss-interviews.mjs';
import { readInterviews } from '../.agents/skills/jobtrail/scripts/interviews.mjs';
import { readActivity, reportStep, recordActivity } from '../.agents/skills/jobtrail/scripts/scheduler/activity.mjs';
import { createDashboardServer } from '../dashboard/serve.mjs';
import { automationRequest } from '../dashboard/automation-service.mjs';
import { outboundStatus, saveOutbound } from '../.agents/skills/jobtrail/scripts/outbound.mjs';

const account={platform:'boss',account:'demo'};
const listing={platform:'boss',id:'job',company:'测试企业',title:'工程师',location:'上海',monthlyMinCny:12000,description:'负责工程项目'};
const message={...account,jobId:'job',threadId:'thread',id:'q',direction:'incoming',text:'请介绍项目',sentAt:new Date().toISOString()};
const time = now=>[now.getHours(),now.getMinutes()].map(n=>String(n).padStart(2,'0')).join(':');
function fixture(t, platforms=['boss']) {
  const dir=mkdtempSync(join(tmpdir(),'jobtrail-worker-'));
  const db=openStore(DatabaseSync,dir,true);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  for (const platform of platforms) saveActiveAccount(db,{...account,platform,evidence:'测试'});
  savePreferences(db,{roles:['工程师'],locations:['上海'],monthlyMinCny:10000,platforms});
  const cv=saveResume(db,dir,{label:'简历',content:'有项目经验',facts:['工程项目']});
  saveJobs(db,[listing]);
  saveMatches(db,[{platform:'boss',id:'job',role:'工程师',level:'high',strengths:['项目经验'],reason:'项目相关',advice:'推荐',resumeId:cv.id}]);
  const now=new Date();
  const config=automationStatus(db).config;
  config.activeHours={start:'00:00',end:'23:59'};
  config.enabled=true;
  Object.assign(config.jobs,{enabled:false,times:[time(now)],days:'daily'});
  Object.assign(config.progress,{start:time(now),end:time(now),interval:30,interviews:false});
  const start = (at=now)=>saveAutomation(db,{...automationStatus(db,at),config},at);
  return {db,dir,cv,now,config,start};
}
function complete(db,id,now,platform='boss',scope='messages',status='complete') {
  return recordSync(db,{platform,account:'demo',scope,status,note:'测试',checkedAt:now.toISOString()},id);
}

test('旧登录启动项不能启动未勾选登录恢复的计划', t => {
  const { dir, start } = fixture(t);
  start();
  const stop = startWorker(dir, { login: true, execute: async () => {} });
  if (stop) stop();
  assert.equal(stop, null);
  assert.equal(workerStatus(dir).online, false);
});

test('四个平台使用同一采集接口，过滤跨站和缺字段的岗位链接',()=>{
  for(const [platform,url] of Object.entries({boss:'https://www.zhipin.com/job_detail/demo.html',
    '51job':'https://jobs.51job.com/shanghai/123.html',liepin:'https://www.liepin.com/job/123.shtml',
    zhaopin:'https://www.zhaopin.com/jobdetail/demo.htm'})) {
    const site=adapter(platform);
    assert.equal(typeof site.detail,'function');
    const result=normalizeCards(platform,[{...listing,url:url+'?track=ignore'},{...listing,url:'https://example.org/'},{url}]);
    assert.equal(result.unrecognized,2);
    assert.equal(result.jobs[0].url,url);
  }
  assert.throws(()=>adapter('other'));
});

test('仅复用近期且条件未变化的岗位，复用结果参与本轮统计',t=>{
  const {db}=fixture(t);
  const input={...account,jobs:[{id:'job',title:'工程师',company:'测试企业'}]};
  const batch=saveSearchBatch(db,input);
  assert.deepEqual(batch.detailIds,[]);
  assert.equal(batch.reused.length,1);
  assert.equal(searchReport(db,{observed:{boss:['job']},receipts:batch.receipts}).total.final.matched,1);
  savePreferences(db,{monthlyMinCny:11000});
  assert.deepEqual(saveSearchBatch(db,input).detailIds,['job']);
  savePreferences(db,{monthlyMinCny:10000});
  saveJobs(db,[{...listing,description:'岗位职责改变'}]);
  assert.deepEqual(saveSearchBatch(db,input).detailIds,['job']);
});

test('本批匹配与搜岗报告一并保存，失败回滚，重复提交不改写匹配',t=>{
  const {db,cv}=fixture(t);
  const batch=saveSearchBatch(db,{...account,jobs:[{...listing,id:'new'}]});
  const match={...account,id:'new',resumeId:cv.id,role:'工程师',level:'medium',strengths:['项目经验'],reason:'工程项目吻合',advice:'推荐'};
  const report={roundId:'match',observed:{boss:['new']},receipts:batch.receipts,matches:[match]};
  assert.throws(()=>saveRoundReport(db,'search',{...report,observed:{boss:['new',null,42]}}));
  assert.equal(listOpportunities(db,['boss'],{phase:'assess',all:true}).total,1);
  assert.equal(saveRoundReport(db,'search',report).total.final.matched,1);
  saveRoundReport(db,'search',{...report,matches:[{...match,level:'low'}]});
  assert.equal(listOpportunities(db,['boss']).counts.ready,2);
});

test('草稿独立于发信记录，预占失败、点击超时与最终回执分别显示',async t=>{
  const {db,dir,config}=fixture(t);
  saveMessages(db,[message]);
  const input={...account,kind:'message',threadId:'thread',operation:'reply:q',text:'项目介绍',authorization:'standing'};
  saveDraft(db,{...input,reason:'待核对'});
  assert.throws(()=>reserveAction(db,input),/授权/);
  const [draft]=listDrafts(db);
  assert.match(draft.reason,/授权/);
  assert.equal(readChatDirectory(dir,null)[0].draftCount,1);
  assert.equal(readChatDirectory(dir,draft.key).at(-1).direction,'draft');
  saveGrant(db,{...account,kind:'reply',enabled:true});
  const {id,actionUid}=reserveAction(db,input);
  const page=dispatchPage({href:'https://www.zhipin.com/web/geek/chat',text:input.text},{id:'q',direction:'incoming'});
  page.click=async()=>{throw new Error('timeout');};
  await assert.rejects(clickReserved(page,db,{id,actionUid,label:'发送'}),/timeout/);
  assert.equal(listDrafts(db)[0].status,'pending');
  assert.match(listDrafts(db)[0].reason,/timeout/);
  const [pending]=pendingActions(db,{thread:'thread'});
  assert.equal(pending.threadId,'thread');
  assert.equal(needsAttention(db,'boss','demo',{config},new Date()),true);
  assert.equal(pending.stage,'attempted');
  assert.match(pending.hint,/原会话/);
  assert.doesNotMatch(JSON.stringify(pending),/项目介绍|timeout|reply:q/);
  assert.deepEqual(pendingActions(db,{thread:'other'}),[]);
  assert.equal(reserveAction(db,input).proceed,false);
  finishAction(db,{id,actionUid,status:'verified',evidence:'已发出'});
  assert.equal(listDrafts(db).length,0);
  assert.equal(readChatDirectory(dir,draft.key).at(-1).direction,'outgoing');
});

test('直接回复仅在授权与原会话一致时填入，失败保留原因，成功等待回执',async t=>{
  const {db}=fixture(t);
  saveMessages(db,[message]);
  saveGrant(db,{...account,kind:'reply',enabled:true});
  const input={...account,threadId:'thread',operation:'reply:q',text:'项目介绍',authorization:'standing',requestId:'reply-q'};
  const current={href:'https://www.zhipin.com/web/geek/chat',text:''};
  const page=dispatchPage(current,{id:'q',direction:'incoming'});
  const read=page.evaluate;
  page.evaluate=async(fn,arg)=>fn.name==='readIdentity'?'demo':fn.name===''?'':read(fn,arg);
  page.fill=async(editor,text)=>{current.text=text;};
  const result=await sendReply(page,db,input,{editor:'.chat-input textarea'});
  assert.equal(page.clicks,1);
  assert.equal(result.status,'pending');
  assert.equal(listDrafts(db)[0].status,'pending');
  assert.equal((await sendReply(page,db,input,{editor:'.chat-input textarea'})).replayed,true);
  assert.throws(()=>reserveAction(db,{...input,kind:'message',text:'另一份原文',requestId:undefined}),/内容已变化/);
  assert.equal(page.clicks,1);
  finishAction(db,{id:result.id,actionUid:result.actionUid,status:'verified',evidence:'原会话显示已发送'});
  assert.deepEqual(listDrafts(db).map(d=>d.text),['另一份原文']);
  assert.equal((await sendReply(page,db,input,{editor:'.chat-input textarea'})).proceed,false);
  assert.equal(page.clicks,1);
  assert.equal(page.clicks,1);
});

test('手动开聊仅限指定岗位，核实用工条件须关联原会话最后一条消息',async t=>{
  const {db,cv,now}=fixture(t);
  const request={...account,jobId:'job',kind:'contact',authorization:'selected',resumeId:cv.id,
    control:'立即沟通',historyEmpty:true,text:'希望了解岗位'};
  const action=reserveAction(db,request);
  assert.equal(action.proceed,true);
  assert.equal(reserveAction(db,request).proceed,false);
  finishAction(db,{id:action.id,actionUid:action.actionUid,status:'verified',threadId:'thread',eventAt:now.toISOString(),evidence:'已开聊'});
  saveMessages(db,[{...message,id:'hello',direction:'outgoing',text:request.text}]);
  const clarification={...account,jobId:'job',threadId:'thread',kind:'message',authorization:'selected',
    operation:'clarify:hello',text:'请问是否需要驻场？'};
  assert.throws(()=>reserveAction(db,{...clarification,jobId:'other'}),/原会话/);
  t.mock.timers.enable({apis:['Date'],now:+now+33_000});
  const next=reserveAction(db,clarification);
  let clicks=0;
  const page={evaluate:async fn=>fn.name==='readControls'?['发送']:fn.name==='readBossMessage'?
    {id:'other',direction:'outgoing'}:{identity:'demo',href:'https://www.zhipin.com/web/geek/chat',text:clarification.text},
    click:async()=>{clicks++;}};
  await assert.rejects(clickReserved(page,db,{id:next.id,actionUid:next.actionUid,label:'发送'}),/页面最新消息/);
  assert.equal(clicks,0);
});

test('BOSS 开聊独立授权，首次发送只归为沟通且后续跳过已聊岗位',async t=>{
  const {db,cv,config,start,now}=fixture(t);
  Object.assign(config.jobs,{enabled:true,apply:true,greet:true});
  config.mode='custom';
  start();
  const {id}=claimRun(db,now);
  const request={...account,jobId:'job',kind:'contact',text:'做过相关工程项目',matchedRole:'工程师',matchEvidence:'已核对',resumeId:cv.id,control:'立即沟通',historyEmpty:true,authorization:'standing'};
  assert.throws(()=>reserveAction(db,{...request,historyEmpty:false},id),/空会话/);
  assert.throws(()=>reserveAction(db,request));
  const action=reserveAction(db,request,id);
  assert.equal(action.proceed,true);
  assert.equal(reserveAction(db,request,id).proceed,false);
  const target={id:action.id,actionUid:action.actionUid,runId:id,label:'立即沟通'};
  let clicks=0, identity='另一个账号';
  const page={
    evaluate:async fn=>fn.name==='readControls'?['立即沟通']:{identity,href:'https://www.zhipin.com/job_detail/job.html',text:request.text},
    click:async()=>{clicks++;},
  };
  await assert.rejects(clickReserved(page,db,target),/账号/);
  identity='demo';
  await clickReserved(page,db,target);
  await assert.rejects(clickReserved(page,db,target),/已尝试/);
  assert.equal(clicks,1);
  assert.throws(()=>finishAction(db,{id:action.id,actionUid:action.actionUid,status:'verified',evidence:'发送成功'}),/会话/);
  finishAction(db,{id:action.id,actionUid:action.actionUid,status:'verified',threadId:'thread',eventAt:now.toISOString(),evidence:'已发送'});
  const [entry]=listHistory(db,'boss','demo',[]);
  assert.equal(entry.kind,'contact');
  assert.equal(entry.threadId,'thread');
  assert.equal(listPipeline(db,'boss','demo',[])[0].applied,false);
  assert.throws(()=>reserveAction(db,request,id),/已有投递/);
  assert.equal(saveSearchBatch(db,{...account,jobs:[listing]}).receipts[0].check.status,'already');
});

test('只看机会和确认模式拒绝冲突授权，首次开聊不能继承投递权限',t=>{
  const {db,config,now,start}=fixture(t);
  config.jobs.enabled=true;
  config.jobs.apply=true;
  assert.throws(()=>start(),/只看机会/);
  config.mode='review';
  assert.throws(()=>start(),/确认/);
  config.mode='custom';
  start();
  const run=claimRun(db,now);
  assert.throws(()=>reserveAction(db,{...account,jobId:'job',kind:'contact',authorization:'standing'},run.id),/超出/);
});

test('反馈仅改变查看顺序，已核实样本不足时保留全部岗位原序',()=>{
  const ids=['j1','j2'];
  const jobs=new Map([['j1',{title:'销售'}],['j2',{title:'工程师'}]]);
  const history=Array.from({length:5},(_,i)=>({jobId:'old'+i,title:'工程师',resumeReply:'replied',applied:true}));
  const roles=['销售','工程师'];
  assert.deepEqual(orderDetails(ids,jobs,history.slice(0,4),roles).detailIds,ids);
  const {detailIds,ranking}=orderDetails(ids,jobs,history,roles);
  assert.deepEqual(detailIds,['j2','j1']);
  assert.equal(ranking[0].known,5);
});

test('半自动和全自动均拦截低起薪和人数跨界的高匹配岗位', t=>{
  for(const mode of ['review','auto']){
    const {db,cv,config,now,start}=fixture(t);
    savePreferences(db,{companySize:{mode:'require',minEmployees:100,maxEmployees:9999},allowReviewCategories:['公司条件','薪资']});
    config.mode=mode;
    Object.assign(config.jobs,{enabled:true,apply:mode==='auto'});
    config.progress.enabled=false;
    start();
    const run=claimRun(db,now);
    for(const [job,error] of [
      [{...listing,id:'salary',salaryLabel:'6千-1万',monthlyMinCny:6000},/薪资下限不足/],
      [{...listing,id:'size',companySize:{minEmployees:50,maxEmployees:150}},/公司人数/],
    ]){
      saveJobs(db,[job]);
      saveMatches(db,[{...job,role:'工程师',level:'high',strengths:['项目经验'],reason:'项目相关',advice:'推荐',resumeId:cv.id}]);
      const intent={...account,kind:'apply',jobId:job.id,reason:'岗位匹配'};
      if(mode==='review') assert.throws(()=>saveReview(db,intent,run.id),/重新核对/);
      else assert.throws(()=>reserveAction(db,{...intent,authorization:'standing',resumeId:cv.id,
        onlineResumeVersion:'v1',matchedRole:'工程师',matchEvidence:'项目经验'},run.id),error);
    }
  }
});

function jobRun(t,mode='custom') {
  const {db,cv,config,now,start}=fixture(t);
  config.mode=mode;
  Object.assign(config.jobs,{enabled:true,apply:mode==='custom',greet:mode==='custom',limit:20});
  config.progress.enabled=false;
  const {revision}=start();
  const {id}=claimRun(db,now);
  const input={...account,kind:'apply',jobId:'job',reason:'项目匹配',authorization:'standing',
    resumeId:cv.id,onlineResumeVersion:'v1',matchedRole:'工程师',matchEvidence:'项目经验'};
  return {db,id,input,revision,now};
}

function reportHistory(db,status) {
  saveRoundReport(db,'search',{roundId:'history',observed:{boss:['job']},receipts:[{...account,id:'job',wasNew:false}],
    assessments:[{platform:'boss',id:'job',status,reason:'先核实原记录',reviewCategories:['投递状态']}]});
}

test('最新搜索记录在机会池、半自动候选、确认和投递登记中一致',t=>{
  for(const status of ['already','review']){
    const {db,id,input,revision}=jobRun(t,'review');
    const item=saveReview(db,input,id);
    reportHistory(db,status);
    assert.equal(listOpportunities(db,[]).rows[0].phase,'verify');
    assert.throws(()=>saveReview(db,input,id),/重新核对/);
    assert.throws(()=>decideReview(db,{revision,id:item.id,decision:'approve'}),/重新核对/);
    const other=jobRun(t);
    reportHistory(other.db,status);
    assert.throws(()=>reserveAction(other.db,other.input,other.id),/已处理|投递状态/);
    assert.throws(()=>reserveAction(other.db,{...other.input,authorization:'selected'}),/已处理|投递状态/);
  }
});

test('没有会话的待核实登记也会阻止半自动批准',t=>{
  const {db,id,input,revision}=jobRun(t,'review');
  const item=saveReview(db,input,id);
  assert.ok(reserveAction(db,{...input,authorization:'selected'}).proceed);
  assert.throws(()=>decideReview(db,{revision,id:item.id,decision:'approve'}),/投递状态待核实/);
});

test('登记后新增的已处理依据会阻止点击前校验',t=>{
  const {db,id,input}=jobRun(t);
  const action=reserveAction(db,input,id);
  reportHistory(db,'already');
  const [{body}]=listActions(db,'boss','demo',[]);
  assert.throws(()=>transaction(db,()=>validateDispatch(db,action.id,body,id)),/已处理/);
});

test('看板单独授权投递和开聊，同时明确显示和执行同账号更窄的限制',t=>{
  for(const kind of ['apply','contact']){
    const {db,id,input}=jobRun(t);
    saveGrant(db,{...account,enabled:true,scope:{locations:['北京']},maxPerDay:3});
    assert.throws(()=>reserveAction(db,input),/已授权范围/);
    const request=kind==='apply'?input:{...input,kind,control:'立即沟通',historyEmpty:true,text:'做过相关项目'};
    assert.match(automationStatus(db).applicationLimits[0].summary,/北京.*3 次/);
    assert.throws(()=>reserveAction(db,request,id),/账号投递限制.*北京.*工作地点不符/);
    assert.deepEqual(readProfile(db).applyGrants[0].scope.locations,['北京']);
    saveGrant(db,{...account,enabled:false});
    assert.ok(reserveAction(db,request,id).proceed);
    assert.deepEqual(readProfile(db).applyGrants,[]);
  }
  const {db,input,id}=jobRun(t,'review');
  saveGrant(db,{...account,enabled:true,scope:{locations:['北京']}});
  assert.throws(()=>saveReview(db,input,id),/账号投递限制.*北京/);
});

test('已开聊岗位补投须核对未发送依据，半自动确认后会话变化须重新检查', t=>{
  for(const changed of [false,true]){
    const {db,cv,config,now,start}=fixture(t);
    config.mode='review';
    config.jobs.enabled=true;
    config.progress.enabled=false;
    const {revision}=start();
    saveMessages(db,[message]);
    const run=claimRun(db,now);
    const intent={...account,kind:'apply',jobId:'job',reason:'岗位匹配'};
    assert.throws(()=>saveReview(db,intent,run.id),/重新核对/);
    const verified={...intent,unsentEvidence:'原会话没有简历记录，岗位页可投递'};
    const item=saveReview(db,verified,run.id);
    complete(db,run.id,now,'boss','jobs');
    finishRun(db,run.id,null,now);
    decideReview(db,{revision,id:item.id,decision:'approve'});
    const task=claimRun(db,new Date());
    assert.equal(runContext(db,task.id).run.reviewId,item.id);
    const submit={...verified,authorization:'standing',resumeId:cv.id,onlineResumeVersion:'v1',
      matchedRole:'工程师',matchEvidence:'项目经验'};
    if(changed){
      saveMessages(db,[{...message,id:'new',text:'岗位已暂停',sentAt:new Date(Date.now()+1000).toISOString()}]);
      assert.throws(()=>reserveAction(db,submit,task.id),/重新核对/);
    }else{
      const action=reserveAction(db,submit,task.id);
      assert.ok(action.proceed);
      finishAction(db,{id:action.id,actionUid:action.actionUid,status:'verified',threadId:message.threadId,evidence:'模拟回执'});
      assert.throws(()=>reserveAction(db,submit,task.id),/确认/);
      assert.equal(listHistory(db,null,null,[]).length,1);
    }
  }
});

test('半自动只允许用户确认的原会话和原文，禁止重复发送',t=>{
  const {db,config,start,now}=fixture(t);
  config.mode='review';
  const {revision}=start();
  saveMessages(db,[message]);
  const {id}=claimRun(db,now);
  const item=saveReview(db,{...account,kind:'reply',threadId:'thread',jobId:'job',text:'原文',reason:'项目介绍'},id);
  const action={...account,kind:'message',authorization:'standing',threadId:'thread',jobId:'job',operation:'reply:q',text:'原文'};
  assert.throws(()=>reserveAction(db,action,id),/超出/);
  complete(db,id,now);
  finishRun(db,id,null,now);
  assert.equal(automationStatus(db).reviews.length,1);
  decideReview(db,{revision,id:item.id,decision:'approve'});
  assert.throws(()=>decideReview(db,{revision,id:item.id,decision:'approve'}));
  const task=claimRun(db,new Date());
  assert.equal(runContext(db,task.id).run.reviewId,item.id);
  assert.throws(()=>reserveAction(db,{...action,text:'修改'},task.id),/确认/);
  assert.equal(reserveAction(db,action,task.id).proceed,true);
  assert.throws(()=>reserveAction(db,action,task.id),/确认/);
  assert.equal(readProfile(db).replyGrants.length,0);
});

test('半自动确认后收到新来信，旧草稿不能发送',t=>{
  const {db,config,start,now}=fixture(t);
  config.mode='review';
  const {revision}=start();
  saveMessages(db,[message]);
  const {id}=claimRun(db,now);
  const item=saveReview(db,{...account,kind:'reply',threadId:'thread',jobId:'job',text:'原文',reason:'项目介绍'},id);
  complete(db,id,now);
  finishRun(db,id,null,now);
  decideReview(db,{revision,id:item.id,decision:'approve'});
  const task=claimRun(db,new Date());
  saveMessages(db,[{...message,id:'new',sentAt:new Date(+now+1000).toISOString()}]);
  assert.throws(()=>reserveAction(db,{...account,kind:'message',authorization:'standing',threadId:'thread',jobId:'job',operation:'reply:q',text:'原文'},task.id),/更新/);
  complete(db,task.id,new Date());
  const result=finishRun(db,task.id);
  assert.equal(result.results[0].status,'skipped');
  assert.equal(result.sent,0);
  assert.equal(result.status,'failed');
});

test('BOSS 回复核对网页最新消息与本地历史编号，错会话或新来信时禁止点击',async t=>{
  const {db,config,start,now}=fixture(t);
  config.mode='custom';
  config.progress.reply=true;
  start();
  saveMessages(db,[message]);
  const nativeId='10000000001';
  saveChat(db,{...account,threadId:'thread',nativeIds:true,messages:[{...message,id:nativeId}]});
  const {id}=claimRun(db,now);
  const action=reserveAction(db,{...account,kind:'message',authorization:'standing',threadId:'thread',
    jobId:'job',operation:'reply:q',text:'项目介绍'},id);
  const target={id:action.id,actionUid:action.actionUid,runId:id,label:'发送'};
  let clicks=0;
  const bubble={id:'other',direction:'incoming'};
  const page={
    evaluate:async fn=>fn.name==='readControls' ? ['发送'] : fn.name==='readBossMessage' ? bubble :
      {identity:'demo',href:'https://www.zhipin.com/web/geek/chat',text:'项目介绍'},
    click:async()=>{clicks++;},
  };
  await assert.rejects(clickReserved(page,db,target),/页面最新消息/);
  Object.assign(bubble,{id:nativeId,direction:'outgoing'});
  await assert.rejects(clickReserved(page,db,target),/页面最新消息/);
  assert.equal(clicks,0);
  bubble.direction='incoming';
  await clickReserved(page,db,target);
  assert.equal(clicks,1);
});

// No real browser. Include both successful and refused dispatches so neither
// accepting every button nor refusing every request can pass these tests.
function dispatchPage(current, last, label = '发送', visibleChat=null) {
  const page = {
    clicks: 0,
    evaluate: async fn => {
      if (fn.name === 'readControls') return [label];
      if (fn.name === 'currentPage') return {identity:'demo', ...current};
      if (fn.name === 'readBossMessage' || fn.name === 'readThreadMessage') return last;
      if (fn.name === 'readVisibleChat') return visibleChat;
      throw new Error('未知测试页面读取器 ' + fn.name);
    },
    click: async () => { page.clicks++; },
  };
  return page;
}

test('BOSS 会话附件仅限指定来信和当前原件，两次点击各一次，确认前后均需平台回执', async t => {
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  for (const change of ['none','new-message']) {
    const {db,dir}=fixture(t);
    savePreferences(db,{companySize:{mode:'require',minEmployees:100,maxEmployees:9999}});
    saveJobs(db,[{...listing,companySize:{minEmployees:100,maxEmployees:499}}]);
    const fileName='resume.pdf';
    const file=join(dir,fileName);
    writeFileSync(file,'测试附件');
    const {id:resumeId}=saveResume(db,dir,{label:'简历',file,content:'工程项目',facts:['工程项目']});
    saveMatches(db,[{...listing,resumeId,level:'high',role:listing.title,strengths:['项目'],reason:'相符',advice:'推荐'}]);
    saveMessages(db,[message]);
    const request={...account,kind:'resume_sent',authorization:'selected',jobId:listing.id,threadId:message.threadId,
      latestMessageId:message.id,resumeId,resumeMethod:'file',fileName,unsentEvidence:'原会话和岗位页均未发简历'};
    assert.throws(()=>reserveAction(db,{...request,authorization:'standing'}),/手动指定/);
    assert.throws(()=>reserveAction(db,{...request,fileName:'other.pdf'}),/附件名称/);
    const {id,actionUid}=reserveAction(db,request);
    const manual={...account,jobId:listing.id,threadId:message.threadId,fileName,evidence:'已核对原会话和唯一附件'};
    const href='https://www.zhipin.com/web/geek/chat';
    const page=dispatchPage({href},message);
    const evaluate=page.evaluate;
    const panel={innerText:'确定向Boss发送简历吗？Boss确认后，该附件简历将直接发送至对方邮箱取消确定'};
    const button={innerText:'发简历',getClientRects:()=>[{}],getAttribute:()=>null,closest:()=>panel};
    const chat={innerText:listing.title,getClientRects:()=>[{}],contains:element=>element===button,
      querySelector:selector=>({innerText:selector==='.base-info'?listing.company:''})};
    const document={querySelectorAll:selector=>selector==='.chat-conversation'?[chat]:[button]};
    page.evaluate=(fn,arg)=>fn.name?evaluate(fn,arg):runInNewContext('('+fn.toString()+')(arg)',{document,location:new URL(href),arg});
    const click=label=>clickReserved(page,db,{id,actionUid,label,manual});
    await assert.rejects(click('确定'),/会话、来信或附件/);
    await click('发简历');
    assert.equal(pendingActions(db)[0].stage,'attachment');
    await assert.rejects(click('发简历'),/已尝试/);
    assert.throws(()=>finishAction(db,{id,actionUid,status:'verified',evidence:'仅弹窗'}),/附件发送确认/);
    t.mock.timers.tick(35000);
    button.innerText='确定';
    if (change==='new-message') {
      saveMessages(db,[{...message,id:'new',sentAt:new Date().toISOString()}]);
      await assert.rejects(click('确定'),/来信/);
      assert.equal(page.clicks,1);
      assert.match(db.prepare('SELECT evidence FROM actions WHERE id=?').get(id).evidence,/未点击确定/);
      continue;
    }
    await click('确定');
    assert.equal(pendingActions(db)[0].stage,'attempted');
    await assert.rejects(click('确定'),/已尝试/);
    assert.equal(page.clicks,2);
    assert.equal(dailyRoundReport(db).apply.total.pending,1);
    assert.equal(reserveAction(db,request).proceed,false);
    finishAction(db,{id,actionUid,status:'verified',evidence:'已发附件',eventAt:new Date().toISOString()});
    assert.equal(dailyRoundReport(db).apply.total.resumeSent,1);
  }
});

test('暂停所有外发保留计划和账号授权，恢复不重启上轮外发',t=>{
  const {db,id,input,revision}=jobRun(t);
  saveGrant(db,{...account,enabled:true});
  const state=saveOutbound(db,{paused:true});
  assert.deepEqual(readProfile(db,{}, {brief:true}).outbound,state);
  assert.deepEqual(runContext(db,id).scope.send,[]);
  assert.throws(()=>reserveAction(db,input,id),/暂停/);
  assert.throws(()=>reserveAction(db,input),/暂停/);
  assert.throws(()=>reserveAction(db,{...input,authorization:'selected'}),/暂停/);
  assert.equal(automationStatus(db).revision,revision);
  assert.ok(automationStatus(db).config.enabled);
  assert.equal(readProfile(db).applyGrants.length,1);
  assert.ok(saveSearchBatch(db,{...account,jobs:[listing]}).receipts.length);
  assert.throws(()=>saveOutbound(db,{paused:false,revision:null}),/变化/);
  saveOutbound(db,{...state,paused:false});
  assert.deepEqual(runContext(db,id).scope.send,[]);
  assert.throws(()=>reserveAction(db,input,id),/授权/);
  assert.ok(reserveAction(db,input).proceed);
});

test('从看板暂停外发撤回排队批准，恢复后要重新确认，不能夹带计划修改',t=>{
  const {db,dir,config,now,start}=fixture(t);
  config.mode='review';
  const {revision}=start();
  saveMessages(db,[message]);
  const {id}=claimRun(db,now);
  const item=saveReview(db,{...account,kind:'reply',threadId:'thread',jobId:'job',text:'原文',reason:'项目介绍'},id);
  complete(db,id,now);
  finishRun(db,id,null,now);
  decideReview(db,{id:item.id,revision,decision:'approve'});
  assert.throws(()=>automationRequest(dir,{setOutbound:{paused:true},pause:true}),/单独/);
  const info=automationRequest(dir,{setOutbound:{paused:true}});
  assert.equal(info.approved,0);
  assert.notEqual(info.reviews[0].id,item.id);
  assert.throws(()=>decideReview(db,{id:info.reviews[0].id,revision,decision:'approve'}),/暂停/);
  automationRequest(dir,{setOutbound:{...info.outbound,paused:false}});
  assert.equal(claimRun(db,new Date()),null);
  assert.throws(()=>decideReview(db,{id:item.id,revision,decision:'approve'}),/待办已变化/);
});

test('登记后撤销授权、暂停、标记已处理、屏蔽公司均使待发回复失效', async t => {
  for (const change of ['revoke','stop','handled','blocked','pause','resume','none']) {
    const {db} = fixture(t);
    const grant = {...account,kind:'reply',enabled:true};
    saveGrant(db,grant);
    saveMessages(db,[message]);
    const request = {...account,kind:'message',authorization:'standing',jobId:'job',threadId:'thread',operation:'reply:q',text:'项目经验'};
    const {id,actionUid} = reserveAction(db,request);
    if (change === 'revoke') saveGrant(db,{...grant,enabled:false});
    if (change === 'stop') saveThreadSettings(db,{...account,threadId:'thread',stopped:true});
    if (change === 'handled') saveThreadSettings(db,{...account,threadId:'thread',handledId:'q'});
    if (change === 'blocked') saveCompany(db,{name:listing.company,mode:'blocked'});
    if (change==='pause' || change==='resume') saveOutbound(db,{paused:true});
    if (change==='resume') saveOutbound(db,{...outboundStatus(db),paused:false});
    const page = dispatchPage({href:'https://www.zhipin.com/web/geek/chat',text:request.text},message);
    const click = () => clickReserved(page,db,{id,actionUid,label:'发送'});
    if (change === 'none') {
      await click();
      assert.equal(page.clicks,1);
      continue;
    }
    await assert.rejects(click(),/授权|暂停|最新|黑名单/);
    const row = db.prepare('SELECT status,evidence,body FROM actions WHERE id=?').get(id);
    assert.equal(row.status,'failed');
    assert.match(row.evidence,/未点击/);
    assert.equal(JSON.parse(row.body).dispatchedAt,undefined);
    saveGrant(db,grant);
    await assert.rejects(click(),/没有待执行动作/);
    assert.equal(page.clicks,0);
  }
});

test('前程无忧、猎聘和智联回复必须核对网页原会话、末条编号和方向', async t => {
  for (const [platform,host] of Object.entries({'51job':'i.51job.com',liepin:'www.liepin.com',zhaopin:'i.zhaopin.com'})) {
    for (const scenario of ['missing','changed','direction','thread','valid','readOnly']) {
      if (scenario==='readOnly' && platform==='51job') continue;
      const {db}=fixture(t,[platform]);
      saveJobs(db,[{...listing,platform}]);
      saveMessages(db,[{...message,platform}]);
      saveGrant(db,{...account,platform,kind:'reply',enabled:true});
      const {id,actionUid}=reserveAction(db,{...account,platform,kind:'message',threadId:message.threadId,
        jobId:'job',operation:'reply:q',authorization:'standing',text:'项目经验'});
      const last={id:'q',direction:'incoming',threadId:message.threadId};
      if (scenario==='changed') last.id='new';
      if (scenario==='direction') last.direction='outgoing';
      if (scenario==='thread') last.threadId='other';
      const visible=scenario==='readOnly'?{latest:{direction:'incoming'}}:null;
      const page=dispatchPage({threadId:message.threadId,href:'https://'+host+'/chat',text:'项目经验'},
        scenario==='missing'||visible?null:last,'发送',visible);
      const result=clickReserved(page,db,{id,actionUid,label:'发送'});
      if (scenario==='valid') await result;
      else if (visible) await assert.rejects(result,/缺少原生/);
      else await assert.rejects(result,/页面最新消息/);
      assert.equal(page.clicks,Number(scenario==='valid'));
    }
  }
});

test('半自动开聊在点击前核实原文，单条确认和最后一个名额只能用一次', async t => {
  for (const actual of ['', '另一句', '原文']) {
    const {db,cv,config,start,now}=fixture(t);
    config.mode='review';
    config.progress.enabled=false;
    Object.assign(config.jobs,{enabled:true,limit:1});
    const {revision}=start();
    const run=claimRun(db,now);
    const item=saveReview(db,{...account,kind:'greet',jobId:'job',text:'原文',reason:'项目相关'},run.id);
    complete(db,run.id,now,'boss','jobs');
    finishRun(db,run.id,null,now);
    decideReview(db,{revision,id:item.id,decision:'approve'});
    const task=claimRun(db,new Date());
    const request={...account,kind:'contact',jobId:'job',authorization:'standing',text:'原文',control:'立即沟通',
      historyEmpty:true,matchedRole:'工程师',matchEvidence:'项目相关',resumeId:cv.id};
    assert.throws(()=>reserveAction(db,{...request,text:'替换'},task.id),/确认/);
    const {id,actionUid}=reserveAction(db,request,task.id);
    const page=dispatchPage({href:'https://www.zhipin.com/job_detail/job.html',text:actual},null,'立即沟通');
    await assert.rejects(clickReserved(page,db,{id,actionUid,runId:task.id,label:'立即沟通',
      manual:{account:'demo',jobId:'job',evidence:'不能将看板确认转为手动点击'}}),/仅手动/);
    const click=()=>clickReserved(page,db,{id,actionUid,runId:task.id,label:'立即沟通'});
    if (actual==='原文') {
      await click();
      await assert.rejects(click(),/已尝试/);
    } else await assert.rejects(click(),/招呼原文/);
    assert.equal(page.clicks,Number(actual==='原文'));
    assert.equal(automationStatus(db).sites[0].sends,1);
  }
});

test('手动搜索和投递使用本轮覆盖，自动轮次拒绝临时放宽', async t=>{
  const {db,cv}=fixture(t);
  savePreferences(db,{schedule:{accepted:['double_weekend']}});
  saveMatches(db,[{...account,id:'job',role:'工程师',level:'high',resumeId:cv.id,strengths:['相关'],reason:'项目',advice:'推荐'}]);
  const override={allowReviewCategories:['作息']};
  const href='https://www.zhipin.com/job_detail/job.html';
  const request={...account,kind:'apply',jobId:'job',resumeId:cv.id,authorization:'selected',onlineResumeVersion:'v1'};
  assert.throws(()=>reserveAction(db,request),/作息/);
  const {id,actionUid}=reserveAction(db,{...request,override});
  const page=dispatchPage({href},null,'投递简历');
  await clickReserved(page,db,{id,actionUid,label:'投递简历'});
  assert.equal(page.clicks,1);
  assert.deepEqual(readProfile(db).preferences.allowReviewCategories,[]);
  const cards={evaluate:async()=>[{...listing,location:'深圳',url:'https://www.zhipin.com/job_detail/second.html'}]};
  const batch=await collectCandidates(cards,db,{...account,override:{locations:['深圳']}});
  assert.deepEqual(batch.detailIds,['second']);
  assert.deepEqual(readProfile(db).preferences.locations,['上海']);
  assert.throws(()=>saveSearchBatch(db,{...account,override,jobs:[]},'run'),/已保存的偏好/);
});

test('受控采集直接提交增量列表，任务与看板运行范围绑定',async t=>{
  const {db,id}=jobRun(t);
  assert.throws(()=>startSearch(db,{override:{}},id),/偏好/);
  assert.throws(()=>startSearch(db,{platforms:['51job']},id),/范围/);
  const start=startSearch(db,{},id);
  const opts={...account,roundId:start.round.id,batchId:start.nextBatchId,runId:id};
  const cards={evaluate:async fn=>fn.name==='readBarrier' ? null : [{...listing,url:'https://www.zhipin.com/job_detail/job.html'},{}]};
  const result=await collectCandidates(cards,db,opts);
  assert.equal(result.total.found,2);
  assert.equal(result.total.missingId,1);
  assert.equal(result.total.final.matched,1);
  assert.equal(result.remaining,0);
  assert.equal(searchStatus(db,{},id).open.length,1);
  assert.equal(searchStatus(db,{}).open.length,0);
  assert.throws(()=>finishSearch(db,opts),/范围/);
  assert.ok(finishSearch(db,opts,id).finished);
});

test('临时方向的匹配只在相应方向、简历和岗位仍一致时生效', t=>{
  const {db,dir,cv}=fixture(t);
  const override={roles:['售前']};
  const report=(id,status)=>saveRoundReport(db,'search',{roundId:'role-'+id,override,
    observed:{boss:[id]},receipts:[{...account,id,wasNew:false}],
    assessments:[{platform:'boss',id,status,reason:'按售前职责核对'}]});
  report('job','excluded');
  assert.equal(listOpportunities(db,[],{override}).total,0);
  assert.equal(listOpportunities(db,[]).counts.ready,1);
  saveJobs(db,[{...listing,id:'other'}]);
  report('other','matched');
  const request={...account,kind:'contact',jobId:'other',authorization:'selected',resumeId:cv.id,
    control:'立即沟通',historyEmpty:true,text:'你好'};
  assert.throws(()=>reserveAction(db,request),/简历匹配/);
  const {id,actionUid}=reserveAction(db,{...request,override});
  assert.ok(id);
  finishAction(db,{id,actionUid,status:'failed',evidence:'未点击'});
  saveJobs(db,[{...listing,id:'other',description:'岗位职责已变化'}]);
  assert.throws(()=>reserveAction(db,{...request,override}),/简历匹配/);
  saveJobs(db,[{...listing,id:'other'}]);
  const updated=saveResume(db,dir,{label:'新版',content:'新简历正文',facts:['新项目']});
  assert.throws(()=>reserveAction(db,{...request,override,resumeId:updated.id}),/简历匹配/);
});

test('实际点击抛错仍为待核实，不允许再次点击',async t=>{
  const {db,cv}=fixture(t);
  const request={...account,kind:'apply',jobId:'job',resumeId:cv.id,authorization:'selected',onlineResumeVersion:'v1'};
  const {id,actionUid}=reserveAction(db,request);
  assert.equal(pendingActions(db)[0].stage,'reserved');
  const page=dispatchPage({href:'https://www.zhipin.com/job_detail/job.html'},null,'投递简历');
  page.click=async()=>{page.clicks++;throw new Error('timeout');};
  const click=()=>clickReserved(page,db,{id,actionUid,label:'投递简历'});
  await assert.rejects(click(),/timeout/);
  await assert.rejects(click(),/已尝试/);
  assert.equal(page.clicks,1);
  assert.equal(db.prepare('SELECT status FROM actions WHERE id=?').get(id).status,'pending');
  const failure={id,actionUid,status:'failed',evidence:'超时，未找到结果'};
  assert.throws(()=>finishAction(db,failure),/platformRejected/);
  assert.throws(()=>finishAction(db,{...failure,platformRejected:'true'}),/platformRejected/);
  const [pending]=pendingActions(db);
  assert.equal(pending.stage,'attempted');
  assert.ok(pending.attemptedAt);
  assert.match(pending.hint,/原岗位的投递记录/);
  const duplicate=reserveAction(db,request);
  assert.equal(duplicate.proceed,false);
  assert.equal(duplicate.id,id);
  finishAction(db,{id,actionUid,status:'verified',evidence:'已在投递列表核实'});
  assert.equal(finishAction(db,failure).status,'verified');
  assert.deepEqual(pendingActions(db),[]);
  assert.equal(reserveAction(db,request).proceed,false);
  assert.equal(page.clicks,1);
});

test('平台明确拒绝可结束已尝试的操作，待核实列表限定本轮账号和任务',async t=>{
  const {db,id:runId,input}=jobRun(t);
  const {id,actionUid}=reserveAction(db,input,runId);
  const context=runContext(db,runId);
  assert.deepEqual(pendingActions(db,{},context).map(row=>row.id),[id]);
  assert.equal(needsAttention(db,'boss','demo',context.plan,new Date()),false);
  assert.deepEqual(pendingActions(db,{}, {...context,scope:{...context.scope,tasks:['messages']}}),[]);
  assert.deepEqual(pendingActions(db,{}, {...context,plan:{accounts:{boss:'other'}}}),[]);
  assert.throws(()=>pendingActions(db,{}, {...context,run:{reviewId:'one'}}),/单条确认/);
  const page=dispatchPage({href:'https://www.zhipin.com/job_detail/job.html'},null,'投递简历');
  await clickReserved(page,db,{id,actionUid,runId,label:'投递简历'});
  const result=finishAction(db,{id,actionUid,status:'failed',platformRejected:true,evidence:'页面明确提示投递被拒绝'});
  assert.equal(result.status,'failed');
  assert.equal(listActions(db,'boss','demo',[])[0].body.platformRejected,true);
  assert.deepEqual(pendingActions(db),[]);
});

test('只看机会不因本地旧来信反复启动模型，半自动仅对新内容拟稿',t=>{
  const {db,config,start,now}=fixture(t);
  saveMessages(db,[message]);
  assert.equal(needsAttention(db,'boss','demo',{config},now),false);
  config.mode='review';
  start();
  const {id}=claimRun(db,now);
  const {plan}=runContext(db,id);
  const needsDraft=()=>needsAttention(db,'boss','demo',plan,now);
  assert.equal(needsDraft(),true);
  saveReview(db,{...account,kind:'reply',threadId:'thread',jobId:'job',text:'原文',reason:'项目介绍'},id);
  assert.equal(needsDraft(),false);
  saveMessages(db,[{...message,id:'another',sentAt:new Date(+now+1000).toISOString()}]);
  assert.equal(needsDraft(),true);
});

test('增量同步只复用成功核对的快照，未变时不启动模型，有新消息恢复处理',async t=>{
  const {db,dir,config,start}=fixture(t);
  const now = new Date(2026,11,21,9);
  config.mode='custom';
  Object.assign(config.progress,{start:'09:00',end:'12:00',reply:true});
  start(now);
  let signature='a', calls=0;
  const tick=()=>runDue(dir,async ({id})=>{calls++;complete(db,id,now);},()=>now,undefined,
    async()=>({status:'observed',signature}));
  await tick();
  now.setMinutes(30);
  const run=await tick();
  assert.equal(run.quickChecks,1);
  assert.equal(run.status,'complete');
  assert.equal(calls,1);
  now.setHours(10,0);
  signature='b';
  await tick();
  assert.equal(calls,2);
  now.setMinutes(30);
  saveMessages(db,[message]);
  await tick();
  assert.equal(calls,3);
});

test('失败仅补查相关平台，验证不自动重试，重启后仍可读取队列',async t=>{
  const {db,dir,config,start}=fixture(t,['boss','liepin']);
  const now = new Date(2026,11,21,9);
  Object.assign(config.progress,{start:'09:00',end:'11:00'});
  start(now);
  const first=claimRun(db,now);
  complete(db,first.id,now,'boss','messages','failed');
  complete(db,first.id,now,'liepin','messages','blocked');
  finishRun(db,first.id,null,now);
  assert.equal(automationStatus(db,now).queue.length,1);
  now.setMinutes(1);
  assert.equal(claimRun(db,now),null);
  now.setMinutes(2);
  assert.equal(claimRun(db,now),null);
  now.setMinutes(15);
  const retry=await runDue(dir,async ({id})=>{complete(db,id,now);},()=>now);
  assert.deepEqual(retry.platforms,['boss']);
  assert.equal(retry.attempt,1);
  assert.deepEqual(automationStatus(db,now).issues.map(i=>i.platform),['liepin']);
  now.setMinutes(30);
  const long=claimRun(db,now);
  now.setHours(10,4);
  complete(db,long.id,now,'boss');
  assert.deepEqual(runContext(db,long.id,now).run.selected,['boss']);
  finishRun(db,long.id,null,now);
  assert.equal(claimRun(db,now),null);
  now.setMinutes(9);
  assert.ok(claimRun(db,now));
  assert.equal(automationStatus(db,now).runs[0].tasks[0],'progress');
});

test('独立后台单实例，模拟执行、暂停、退出均不依赖看板进程',async t=>{
  const {dir,db,now,start}=fixture(t);
  const plan=start();
  let calls=0;
  const stop=startWorker(dir,{execute:async({id})=>{calls++;complete(db,id,now);},inspect:async()=>({status:'unknown'}),interval:30});
  try {
    assert.equal(workerStatus(dir).online,true);
    assert.equal(startWorker(dir),null);
    for (let i=0;i<20 && !calls;i++) await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(calls,1);
    saveAutomation(db,{revision:plan.revision,pause:true});
    for (let i=0;i<20 && workerStatus(dir).online;i++) await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(workerStatus(dir).online,false);
  } finally { stop(); }
});

// All times and employers below are synthetic. Use the real SQLite queue,
// authorization checks and browser action code, with no network or real sends.
function automatic(t,platforms=['boss']) {
  t.mock.timers.enable({apis:['Date'],now:+new Date(2027,1,1,9)});
  const f=fixture(t,platforms);
  f.config.mode='auto';
  f.config.activeHours={start:'08:00',end:'22:00'};
  Object.assign(f.config.jobs,{enabled:true,apply:true,greet:true});
  Object.assign(f.config.progress,{reply:true,followup:true,interviews:true,end:'21:00'});
  return {...f,advance:seconds=>t.mock.timers.tick(seconds*1000)};
}

test('全自动跑通四平台同轮搜岗、申请、回复、跟进和面试登记，操作按回执入库',async t=>{
  const platforms=['boss','51job','liepin','zhaopin'];
  const {db,dir,cv,advance,start}=automatic(t,platforms);
  start();
  let count=0;
  const run=await runDue(dir,async({id})=>{
    const {scope,run}=runContext(db,id);
    assert.deepEqual(scope.send,['reply','followup','apply','greet']);
    assert.deepEqual(scope.platforms,platforms);
    assert.deepEqual(run.scopes,['jobs','messages','interviews']);
    const old=new Date(Date.now()-6*86400000).toISOString();
    const linked={...account,threadId:'old',jobId:'previous'};
    saveJobs(db,[{...listing,id:'previous',company:'历史企业'},{...listing,id:'incoming',company:'新来信企业'}]);
    syncHistory(db,[{...linked,eventAt:old,evidence:'历史投递'}]);
    saveJobProgress(db,[{...linked,stage:'waiting',checkedAt:old,evidence:'已投未回复'}]);
    saveMessages(db,[{...message,jobId:'incoming',sentAt:new Date().toISOString()},
      {...linked,id:'out',direction:'outgoing',text:'上次联系',sentAt:old}]);
    const send=async (input,last,label)=>{
      const action=reserveAction(db,{...account,...input,authorization:'standing'},id);
      assert.equal(action.proceed,true);
      const page={evaluate:async fn=>fn.name==='readControls'?[label]:fn.name==='readBossMessage'?last:
        {identity:'demo',href:last?'https://www.zhipin.com/web/geek/chat':'https://www.zhipin.com/job_detail/job.html',text:input.text},
        click:async()=>{count++;}};
      await clickReserved(page,db,{id:action.id,actionUid:action.actionUid,runId:id,label});
      finishAction(db,{id:action.id,actionUid:action.actionUid,status:'verified',eventAt:new Date().toISOString(),evidence:'测试回执'});
    };
    await send({kind:'message',threadId:'thread',jobId:'incoming',operation:'reply:q',text:'模拟回复'},
      {id:'q',direction:'incoming'},'发送');
    const follow={...linked,kind:'message',operation:'follow-up:out',text:'模拟跟进'};
    advance(29);
    assert.throws(()=>reserveAction(db,{...follow,authorization:'standing'},id),/访问过快/);
    advance(3);
    await send(follow,{id:'out',direction:'outgoing'},'发送');
    advance(60);
    const batch=saveSearchBatch(db,{...account,jobs:[listing,listing]});
    assert.equal(batch.reused.length,1);
    assert.equal(batch.receipts[1].check.status,'repeat');
    const application={kind:'apply',jobId:'job',resumeId:cv.id,onlineResumeVersion:'v1',matchedRole:'工程师',matchEvidence:'项目'};
    await send(application,null,'投递简历');
    assert.equal(reserveAction(db,{...account,...application,authorization:'standing'},id).proceed,false);
    assert.equal(saveSearchBatch(db,{...account,jobs:[listing]}).receipts[0].check.status,'already');
    const interview={account:'demo',checkedAt:new Date().toISOString(),sourceUrl:'https://www.zhipin.com/web/geek/recommend?tab=3&page=1',
      rows:[{jobId:'incoming',jobUrl:'https://www.zhipin.com/job_detail/incoming.html',company:'新来信企业',title:'工程师',
        date:'2027-02-03',time:'10:00',status:'arranged',place:'演示地点',mode:'视频面试',evidence:'测试面试安排'}]};
    assert.equal(syncBossInterviews(db,interview).added,1);
    assert.equal(syncBossInterviews(db,interview).added,0);
    for (const platform of platforms) for (const scope of run.scopes) complete(db,id,new Date(),platform,scope);
  });
  assert.equal(run.status,'complete',JSON.stringify(run.results));
  assert.equal(run.results.length,12);
  assert.equal(run.sent,3);
  assert.equal(run.pending,0);
  assert.equal(count,3);
  assert.equal(readInterviews(db)[0].status,'scheduled');
  assert.equal(claimRun(db),null);
});

test('并发抢占和高频访问按 SQLite 限制，改计划或重开库不会清零',async t=>{
  const {db,dir,config,start,advance}=automatic(t);
  start();
  saveIntervals(db,{revision:null,values:{jitterSeconds:0}});
  const claims=await Promise.all(Array.from({length:30},async()=>claimRun(db)));
  assert.equal(claims.filter(Boolean).length,1);
  const {id}=claims.find(Boolean);
  const step=(kind='page')=>transaction(db,()=>takeStep(db,config,id,'boss',kind));
  assert.equal(step(),0);
  for (let i=0;i<100;i++) assert.equal(step(),6000);
  const db2=openStore(DatabaseSync,dir,true);
  try {
    advance(5);
    assert.equal(transaction(db2,()=>takeStep(db2,config,id,'boss','page')),1000);
  } finally {db2.close();}
  advance(1);
  assert.equal(step(),0);
  for(let i=0;i<30;i++){assert.equal(step('reserve'),0);advance(40);}
  assert.throws(()=>step('reserve'),/发送上限/);
  for(let i=2;i<16;i++){assert.equal(step(),0);advance(10);}
  assert.equal(step(),0);
  const result=finishRun(db,id);
  assert.equal(result.usage[0].pages,17);
  assert.equal(result.usage[0].sends,30);
  const fresh=start(new Date());
  assert.equal(fresh.sites[0].pages,17);
  assert.equal(fresh.sites[0].sends,30);
  assert.equal(claimRun(db),null);
});

test('新计划每日投递额度可选，旧额度保留，明确清空才解除',t=>{
  const {db,config,start}=automatic(t);
  assert.equal(config.jobs.limit,null);
  config.jobs.limit=200;
  assert.equal(start().config.jobs.limit,200);
  delete config.jobs.limit;
  assert.equal(start().config.jobs.limit,200);
  assert.match(claimRun(db).prompt,/合计上限 200/);
  for (const value of [0,-1,0.5,'',false]) {
    config.jobs.limit=value;
    assert.throws(()=>start(),/正整数/);
  }
  config.jobs.limit=null;
  assert.equal(start().config.jobs.limit,null);
});

test('整日排程可超过 32 轮和 200 次发送，保留间隔且次日不回放',t=>{
  const {db,config,start,advance}=automatic(t,['boss','liepin']);
  config.progress.interval=15;
  config.jobs.times=Array.from({length:24},(_,i)=>'09:'+String(i).padStart(2,'0'));
  start();
  const starts=[];
  for(let n=0;n<52;n++){
    const boundary=Date.now();
    const work=claimRun(db);
    if (work) {
      assert.match(work.prompt,/页面操作次数不设上限/);
      assert.doesNotMatch(work.prompt,/null 次|合计上限/);
      const {run}=runContext(db,work.id);
      starts.push(Date.now());
      if (run.selected.includes('liepin')) {
        const step=kind=>transaction(db,()=>takeStep(db,config,work.id,'liepin',kind));
        for(let i=0;i<15;i++) {
          assert.equal(step('page'),0);
          if(i%2===0) assert.equal(step('reserve'),0);
          advance(20);
        }
      }
      for (const p of run.selected) for(const scope of run.scopes) complete(db,work.id,new Date(),p,scope);
      finishRun(db,work.id);
    }
    advance((boundary+900000-Date.now())/1000);
  }
  assert.equal(starts.length,49);
  assert.ok(starts.slice(1).every((v,i)=>v-starts[i]>=900000));
  const [boss,liepin]=automationStatus(db).sites;
  assert.equal(boss.rounds,49);
  assert.equal(limits.pagesPerDay,null);
  assert.equal(limits.pagesPerRun,null);
  assert.equal(liepin.rounds,49);
  assert.equal(liepin.pages,49 * 15);
  assert.equal(liepin.sends,49 * 8);
  assert.equal(claimRun(db),null);
  advance(10*3600);
  assert.equal(claimRun(db),null);
  assert.equal(automationStatus(db).sites[1].pages,0);
  advance(3600);
  const next=claimRun(db);
  assert.deepEqual(runContext(db,next.id).scope.platforms,['boss','liepin']);
  assert.equal(automationStatus(db).sites[0].rounds,1);
});

test('HTTP 429 按更长的 Retry-After 停止所有范围，不能改配置跳过，需手动恢复',async t=>{
  const {db,start,advance,config}=automatic(t,['boss','liepin']);
  start();
  const {id}=claimRun(db);
  let visits=0;
  const page={goto:async()=>{visits++;return {status:429,headers:{'retry-after':'10800'}};}};
  const visit=()=>visitPage(page,db,{runId:id,platform:'boss',url:'https://www.zhipin.com/'});
  await assert.rejects(visit(),/平台限制/);
  await assert.rejects(visit(),/已暂停/);
  assert.equal(visits,1);
  assert.throws(()=>transaction(db,()=>takeStep(db,config,id,'boss','reserve')),/已暂停/);
  for(const scope of ['messages','jobs','interviews'])complete(db,id,new Date(),'liepin',scope);
  const results=finishRun(db,id);
  assert.equal(results.status,'partial');
  assert.ok(results.results.filter(r=>r.platform==='boss').every(row=>row.status==='limited'));
  assert.equal(automationStatus(db).queue.length,0);
  const {revision,sites}=start();
  const restore=()=>resumePlatform(db,{revision,resumePlatform:'boss',heldAt:sites[0].heldAt});
  advance(7200);
  assert.throws(restore,/限制访问/);
  const healthy=claimRun(db);
  assert.deepEqual(runContext(db,healthy.id).scope.platforms,['liepin']);
  for(const scope of ['messages','interviews'])complete(db,healthy.id,new Date(),'liepin',scope);
  finishRun(db,healthy.id);
  advance(3660);
  assert.equal(automationStatus(db).sites[0].hold,'limited');
  restore();
  assert.throws(restore,/已变化/);
  assert.equal(automationStatus(db).sites[0].hold,undefined);
  const late=claimRun(db);
  assert.ok(!late || !runContext(db,late.id).scope.platforms.includes('boss'));
});

test('超出时段不发、不访问、不重试，跨日不补跑旧任务',async t=>{
  const {db,config,start,advance}=automatic(t);
  config.progress.interval=5;
  assert.throws(()=>start(),/15–1440/);
  config.progress.interval=15;
  config.activeHours.end='09:01';
  assert.throws(()=>start(),/时段/);
  config.progress.end='09:01';
  start();
  const {id}=claimRun(db);
  advance(120);
  assert.throws(()=>runContext(db,id),/本轮已结束/);
  await assert.rejects(visitPage({goto:()=>assert.fail()},db,{runId:id,platform:'boss',url:'https://www.zhipin.com/'}),/已结束/);
  finishRun(db,id,'timeout');
  assert.equal(automationStatus(db).queue.length,0);
  advance(23*3600);
  assert.equal(claimRun(db),null);
  assert.equal(automationStatus(db).queue.length,0);
});

test('临时错误依次等待 15、30 分钟，连续三次失败后两小时内禁止补查',t=>{
  const {db,config,start,advance}=automatic(t);
  config.jobs.enabled=false;
  config.progress.interval=15;
  start();
  function fail(){
    const {id}=claimRun(db);
    finishRun(db,id,'error');
    return automationStatus(db);
  }
  assert.equal(Date.parse(fail().queue[0].after)-Date.now(),900000);
  advance(900);
  assert.equal(Date.parse(fail().queue[0].after)-Date.now(),1800000);
  advance(900);
  assert.equal(claimRun(db),null);
  advance(900);
  assert.equal(fail().queue.length,0);
  for(let i=1;i<8;i++){advance(900);assert.equal(claimRun(db),null);}
  advance(900);
  assert.ok(claimRun(db));
});

test('默认全自动工作日四个平台各 13 轮，两个找岗时段合并，单次 5 秒心跳不产生新访问',async t=>{
  const ids=['boss','51job','liepin','zhaopin'];
  const {db,dir,advance}=automatic(t,ids);
  const data=automationStatus(db);
  Object.assign(data.config,{enabled:true,mode:'auto'});
  data.config.jobs.apply=true;
  Object.assign(data.config.progress,{reply:true,followup:true});
  saveAutomation(db,data);
  const starts=[],jobChecks=[];
  const execute=async ({id})=>{
    const {run}=runContext(db,id);
    starts.push(time(new Date()));
    if(run.tasks.includes('jobs')) jobChecks.push(time(new Date()));
    for(const platform of run.selected) for(const scope of run.scopes) complete(db,id,new Date(),platform,scope);
  };
  for(let h=9;h<=23;h++){
    await runDue(dir,execute);
    if (h===23) assert.deepEqual(automationStatus(db).sites.map(s=>s.rounds),[13,13,13,13]);
    advance(5);
    assert.equal(claimRun(db),null);
    advance(1795);
    assert.equal(claimRun(db),null);
    advance(1800);
  }
  assert.deepEqual(starts,Array.from({length:13},(_,i)=>String(i+9).padStart(2,'0')+':00'));
  assert.deepEqual(jobChecks,['09:00','14:00']);
  assert.equal(automationStatus(db).runs.length,10);
  for(const site of automationStatus(db).sites) assert.equal(site.rounds,0);
});

test('验证码、登录或限流提示让页面采集立刻停止，状态写入后不能覆盖为成功',async t=>{
  const platforms=['boss','liepin','51job'];
  const {db,start,advance}=automatic(t,platforms);
  start();
  const {id}=claimRun(db);
  for (const [platform,barrier,url] of [
    ['boss','blocked','https://www.zhipin.com/'],
    ['liepin','login','https://c.liepin.com/'],
    ['51job','limited','https://we.51job.com/pc/my/myjob'],
  ]) {
    let calls=0;
    const page={goto:async()=>{calls++;},evaluate:async()=>barrier};
    await assert.rejects(visitPage(page,db,{runId:id,platform,url}),e=>e.platformStatus===barrier);
    complete(db,id,new Date(),platform);
    await assert.rejects(visitPage(page,db,{runId:id,platform,url}),/已暂停/);
    assert.equal(calls,1);
    advance(4);
  }
  const result=finishRun(db,id);
  assert.equal(result.status,'failed');
  assert.equal(result.results.filter(r=>r.status==='complete').length,0);
  assert.equal(automationStatus(db).next,null);
  advance(3600);
  assert.equal(claimRun(db),null);
  assert.deepEqual(automationStatus(db).sites.map(s=>s.hold),['blocked','login','limited']);
});

test('旧版运行中断且没有访问计数时不自动重放，下一正常时段仍可启动',t=>{
  const {db,start,advance}=automatic(t);
  start();
  const {id}=claimRun(db);
  saveSetting(db,'automationTraffic',{sites:{}});
  assert.equal(finishRun(db,id,'interrupted').status,'failed');
  assert.equal(automationStatus(db).queue.length,0);
  advance(1800);
  assert.ok(claimRun(db));
});

test('看板在运行时只读取新增日志，限制来源，不暴露原文或混入另一轮',async t=>{
  const {db,dir,start,advance}=automatic(t);
  start();
  const server=createDashboardServer(dir,{execute:async()=>null});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port+'/api/profile/automation/activity';
  const headers={'X-JobTrail-Profile':'1'};
  const read=async (query='')=>(await fetch(url+query,{headers})).json();
  assert.equal((await fetch(url)).status,403);
  assert.equal((await fetch(url,{headers:{...headers,origin:'https://example.org'}})).status,403);
  assert.deepEqual((await read()).events,[]);
  const {id}=claimRun(db);
  const before=await read();
  assert.equal(before.status,'running');
  assert.equal(before.events.length,1);
  const after='?after='+before.events[0].seq;
  const step={platform:'boss',step:'chat'};
  assert.throws(()=>reportStep(db,'other',step));
  assert.throws(()=>reportStep(db,id,{...step,platform:'liepin'}));
  assert.throws(()=>reportStep(db,id,{...step,text:'私密文字'}));
  assert.throws(()=>reportStep(db,id,{...step,step:'skip',reason:'私密文字'}));
  reportStep(db,id,step);
  saveMessages(db,[{...message,text:'私密文字',id:'private-message',sentAt:new Date().toISOString()}],id);
  reportStep(db,id,{platform:'boss',step:'skip',reason:'unclear'});
  const delta=await read(after);
  assert.deepEqual(delta.events.map(e=>e.kind),['ai','system','ai']);
  assert.match(delta.events[1].detail,/来信 1/);
  assert.match(delta.events[2].detail,/需要本人确认/);
  assert.deepEqual((await read('?after='+delta.events.at(-1).seq)).events,[]);
  for(const scope of ['jobs','messages','interviews']) complete(db,id,new Date(),'boss',scope);
  finishRun(db,id);
  const first=await read();
  assert.equal(first.status,'complete');
  assert.equal(first.events.at(-1).title,'本轮已完成');
  assert.doesNotMatch(JSON.stringify(first),/私密文字|private-message|demo|测试企业/);
  assert.throws(()=>reportStep(db,id,step));
  advance(1800);
  const next=claimRun(db);
  assert.notEqual(next.id,id);
  assert.deepEqual(await read('?run='+id),first);
  assert.equal((await read()).events.length,1);
  assert.equal((await read('?run=missing')).runId,null);
});

test('初筛和匹配汇总来自实际结果，回滚不留日志，历史限制在最近十轮各二百条',t=>{
  const {db,cv,start,advance}=automatic(t);
  start();
  const {id}=claimRun(db);
  saveSearchBatch(db,{...account,jobs:[listing,listing,{...listing,id:'below',monthlyMinCny:6000,salaryLabel:'6-8K'}]},id);
  const input={platform:'boss',id:'job',resumeId:cv.id,level:'review',strengths:['私密经历'],reason:'私密原因',
    advice:'私密建议',role:'私密岗位',reviewCategories:['学历','作息']};
  saveMatches(db,[input],id);
  assert.throws(()=>transaction(db,()=>{
    recordActivity(db,id,'stage','boss',{step:'chat'});
    throw new Error('回滚');
  }));
  const {events}=readActivity(db);
  assert.equal(events.length,3);
  assert.match(events[1].detail,/重复 1.*复用匹配 1.*已排除 1.*薪资/);
  assert.match(events[2].detail,/待核实 1.*作息.*学历/);
  assert.doesNotMatch(JSON.stringify(events),/私密|测试企业/);
  transaction(db,()=>{
    for(let i=0;i<210;i++) recordActivity(db,id,'page','boss',{pages:i+1});
  });
  assert.equal(readActivity(db).events.length,200);
  let current=id;
  for(let i=0;i<10;i++){
    const run=runContext(db,current).run;
    for(const scope of run.scopes)complete(db,current,new Date(),'boss',scope);
    finishRun(db,current);
    advance(1800);
    current=claimRun(db).id;
  }
  assert.equal(db.prepare('SELECT count(*) n FROM automation_events WHERE run_id=?').get(id).n,0);
  assert.equal(readActivity(db,{runId:id}).events.length,0);
});

test('操作间隔仅允许整数秒，单独保存、恢复和冲突检查不影响计划',t=>{
  const {db,start}=automatic(t);
  const defaults=intervals(db);
  assert.deepEqual(defaults.values,{pageSeconds:6,crossPlatformSeconds:2,sendSeconds:30,jitterSeconds:2});
  for (const values of [{},{pageSeconds:0},{sendSeconds:9},{sendSeconds:601},{pageSeconds:121},
    {pageSeconds:3.5},{pageSeconds:'4'},{crossPlatformSeconds:null},{crossPlatformSeconds:61},{pagesPerRun:999}]) {
    assert.throws(()=>saveIntervals(db,{revision:null,values}),/间隔/);
  }
  const plan=start();
  for (const jitterSeconds of [-1,11,1.5,'2',null]) {
    assert.throws(()=>saveIntervals(db,{revision:null,values:{jitterSeconds}}),/随机加时/);
  }
  const pace=saveIntervals(db,{revision:null,values:{pageSeconds:2,sendSeconds:10}});
  assert.throws(()=>saveIntervals(db,{revision:null,reset:true}),/已在别处修改/);
  assert.equal(automationStatus(db).limits.sendSeconds,10);
  assert.deepEqual(saveIntervals(db,{revision:pace.revision,reset:true}).values,defaults.values);
  assert.equal(automationStatus(db).revision,plan.revision);
});

test('两个连接的手动和自动操作共用页面、切换、发送间隔，改秒数不清零',async t=>{
  const {db,dir,config,start,advance}=automatic(t,['boss','liepin']);
  const plan=start();
  const {id}=claimRun(db);
  const manual=openStore(DatabaseSync,dir,true);
  try {
    const step=(kind,platform='boss')=>transaction(db,()=>takeStep(db,config,id,platform,kind));
    const hand=kind=>transaction(manual,()=>takeStep(manual,null,null,'boss',kind));
    const fixed=saveIntervals(manual,{revision:null,values:{jitterSeconds:0}});
    await accessStep(manual,null,'boss');
    assert.equal(step('page'),6000);
    assert.equal(step('page','liepin'),2000);
    advance(2);
    assert.equal(step('page','liepin'),0);
    assert.equal(hand('page'),4000);
    saveIntervals(manual,{revision:fixed.revision,values:{pageSeconds:3,crossPlatformSeconds:1,sendSeconds:12}});
    assert.equal(step('page'),1000);
    advance(1);
    assert.equal(step('page'),0);
    assert.equal(hand('page'),3000);
    assert.equal(hand('reserve'),0);
    assert.equal(step('reserve'),12000);
    advance(3);
    assert.equal(hand('click'),0);
    advance(9);
    assert.equal(step('reserve'),0);
    assert.equal(step('click'),3000);
    advance(3);
    assert.equal(step('click'),0);
    assert.equal(hand('click'),12000);
    const status=automationStatus(db);
    assert.equal(status.revision,plan.revision);
    assert.equal(status.sites[0].sends,2);
    assert.equal(status.sites[0].pages,4);
    assert.equal(status.runs[0].id,id);
    assert.deepEqual(finishRun(db,id).usage[0],{platform:'boss',pages:2,sends:1});
  } finally {manual.close();}
});

test('计时器提前 1 毫秒唤醒时，访问、登记和点击前检查都补足原间隔',async t=>{
  const {db,cv}=automatic(t);
  saveIntervals(db,{revision:null,values:{pageSeconds:2,sendSeconds:10,jitterSeconds:0}});
  const waits=[];
  t.mock.method(timers,'setTimeout',async ms=>{
    waits.push(ms);
    t.mock.timers.tick(ms>1?ms-1:ms);
  });
  const start=Date.now();
  await accessStep(db,null,'boss');
  await accessStep(db,null,'boss');
  await waitForDispatch(db,null,'boss');
  assert.equal(transaction(db,()=>takeStep(db,null,null,'boss','reserve')),0);
  const request={...account,kind:'apply',jobId:'job',resumeId:cv.id,onlineResumeVersion:'v1',authorization:'selected'};
  const action=await reserveForExecution(db,request);
  assert.equal(action.proceed,true);
  assert.equal((await reserveForExecution(db,request)).proceed,false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM actions').get().n,1);
  assert.deepEqual(waits,[2000,1,2000,1,10000,1]);
  assert.equal(Date.now()-start,14000);
});

test('补足时差后，其他连接已占用时仍停止，不自动追赶新的间隔',async t=>{
  const {db,dir}=automatic(t);
  saveIntervals(db,{revision:null,values:{pageSeconds:2,jitterSeconds:0}});
  await accessStep(db,null,'boss');
  const waits=[];
  t.mock.method(timers,'setTimeout',async ms=>{
    waits.push(ms);
    if (ms>1) t.mock.timers.tick(ms-1);
    else {
      t.mock.timers.tick(ms);
      const other=openStore(DatabaseSync,dir,true);
      try { assert.equal(transaction(other,()=>takeStep(other,null,null,'boss','page')),0); }
      finally { other.close(); }
    }
  });
  await assert.rejects(accessStep(db,null,'boss'),/间隔已变化或被占用/);
  assert.deepEqual(waits,[2000,1]);
  assert.equal(automationStatus(db).sites.find(row=>row.platform==='boss').pages,2);
});

test('手动点击与自动点击核对相同条件，重复提交不消耗额外次数',async t=>{
  const {db,cv}=automatic(t);
  const input={...account,kind:'apply',jobId:'job',resumeId:cv.id,onlineResumeVersion:'v1',authorization:'selected'};
  const action=await reserveForExecution(db,input);
  assert.equal(action.proceed,true);
  assert.equal((await reserveForExecution(db,input)).proceed,false);
  let clicks=0;
  const page={evaluate:async fn=>fn.name==='readControls'?['投递简历']:
    {identity:'demo',href:'https://www.zhipin.com/job_detail/job.html'},click:async()=>{clicks++;}};
  const args={id:action.id,actionUid:action.actionUid,label:'投递简历'};
  await assert.rejects(clickReserved(page,db,{...args,runId:'other'}),/不在本轮/);
  await clickReserved(page,db,args);
  await assert.rejects(clickReserved(page,db,args),/动作已尝试/);
  assert.equal(clicks,1);
  const site=automationStatus(db).sites[0];
  assert.equal(site.pages,1);
  assert.equal(site.sends,1);
});

test('未开启计划也能暂停和恢复，手动触发的限流不能由定时任务或改秒数绕过',async t=>{
  const {db,start,advance}=automatic(t);
  let requests=0;
  const url='https://www.zhipin.com/';
  const page={goto:async()=>{requests++;return {status:429,headers:{'retry-after':'7400'}};}};
  await assert.rejects(visitPage(page,db,{platform:'boss',url}),e=>e.platformStatus==='limited');
  const site=automationStatus(db).sites[0];
  assert.equal(site.hold,'limited');
  const args={revision:null,resumePlatform:'boss',heldAt:site.heldAt};
  saveIntervals(db,{revision:null,values:{pageSeconds:2}});
  await assert.rejects(accessStep(db,null,'boss'),/已暂停/);
  advance(7200);
  assert.throws(()=>resumePlatform(db,args),/限制访问/);
  advance(200);
  resumePlatform(db,args);
  assert.equal(automationStatus(db).config.enabled,false);
  const plan=start();
  await assert.rejects(visitPage(page,db,{platform:'boss',url}),e=>e.platformStatus==='limited');
  assert.equal(claimRun(db),null);
  assert.equal(automationStatus(db).revision,plan.revision);
  assert.equal(requests,2);
});

test('手动登录检查、岗位详情和已读会话逐步计数，遇到平台限制即停止',async t=>{
  const {db,dir,advance}=automatic(t);
  const count=()=>automationStatus(db).sites[0].pages;
  let visits=0;
  const page={
    goto:async()=>{visits++;},
    waitForFunction:async()=>true,
    snapshot:async()=>{},
    evaluate:async fn=>({
      readBarrier:null,
      loginStatus:'signed_in',
      readDetail:{status:'incomplete'},
      listState:{total:1,height:60,end:true},
      selectReadContact:{skip:'unread'},
    })[fn.name],
  };
  const previous=globalThis.createTaskSpace;
  globalThis.createTaskSpace=async name=>({name,ownership:'agent',page:()=>page});
  t.after(()=>{if (previous) globalThis.createTaskSpace=previous;else delete globalThis.createTaskSpace;});
  const log=t.mock.method(console,'log',()=>{});
  await probeLogins(['boss'],dir);
  assert.match(log.mock.calls.at(-1).arguments[0],/signed_in/);
  assert.equal(count(),1);
  advance(8);
  saveJobs(db,[{...listing,url:'https://www.zhipin.com/job_detail/job.html'}]);
  assert.equal(await collectCandidateDetail(page,db,{...account,id:'job'}),'incomplete');
  assert.equal(count(),2);
  advance(8);
  const sync=await syncBossChats(page,{directory:dir,account:'demo',limit:1,unreadChecked:true});
  assert.equal(sync.skipped[0].reason,'unread');
  assert.equal(count(),3);
  complete(db,undefined,new Date(),'boss','messages','blocked');
  await probeLogins(['boss'],dir);
  assert.match(log.mock.calls.at(-1).arguments[0],/blocked/);
  assert.equal(count(),3);
  assert.equal(visits,2);
});

test('手动首次消息核对当前会话，切换对象后不使用原先的发送许可',async t=>{
  const {db}=automatic(t);
  const action=await reserveForExecution(db,{...account,kind:'message',threadId:'new',operation:'greet',
    authorization:'selected',text:'项目成果摘要'});
  let clicks=0;
  let threadId='different';
  const page={evaluate:async fn=>fn.name==='readControls'?['发送']:fn.name==='readBossMessage'?null:
    {identity:'demo',threadId,href:'https://www.zhipin.com/web/geek/chat',text:'项目成果摘要'},
    click:async()=>{clicks++;}};
  const args={id:action.id,actionUid:action.actionUid,label:'发送'};
  await assert.rejects(clickReserved(page,db,args),/当前会话/);
  assert.equal(clicks,0);
  threadId='new';
  await clickReserved(page,db,args);
  assert.equal(clicks,1);
});

test('每次放行只抽一次随机加时，跨连接复查、预检和竞争等待不会重抽',t=>{
  const {db,dir,config,start,advance}=automatic(t,['boss','liepin']);
  start();
  const {id}=claimRun(db);
  const manual=openStore(DatabaseSync,dir,true);
  try {
    const step=(kind,platform='boss',preview=false)=>transaction(db,()=>takeStep(db,config,id,platform,kind,new Date(),preview));
    const hand=kind=>transaction(manual,()=>takeStep(manual,null,null,'boss',kind));
    const sample=t.mock.method(Math,'random',()=>0.5);
    assert.equal(hand('page'),0);
    assert.equal(step('page'),7000);
    assert.equal(step('page','liepin'),3000);
    advance(3);
    assert.equal(hand('page'),4000);
    assert.equal(step('click','boss',true),4000);
    assert.equal(sample.mock.callCount(),1);
    assert.equal(step('page','liepin'),0);
    advance(4);
    assert.equal(step('click','boss',true),0);
    assert.equal(sample.mock.callCount(),2);
    sample.mock.mockImplementation(()=>0.999999);
    assert.equal(step('reserve'),0);
    assert.equal(step('click'),0);
    assert.equal(hand('reserve'),32000);
    assert.equal(hand('click'),32000);
    assert.equal(hand('page'),8000);
    assert.equal(step('page','liepin'),4000);
    advance(8);
    assert.equal(hand('click'),24000);
    const saved=saveIntervals(manual,{revision:null,values:{jitterSeconds:10}});
    assert.equal(step('click'),32000);
    saveIntervals(db,{revision:saved.revision,values:{jitterSeconds:0}});
    assert.equal(hand('reserve'),22000);
    assert.equal(sample.mock.callCount(),4);
  } finally { manual.close(); }
});

test('旧的时间戳和三项间隔设置可沿用，首次放行后自动开始随机加时',t=>{
  const {db,advance}=automatic(t);
  saveSetting(db,'accessIntervals',{revision:'old',values:{pageSeconds:5,crossPlatformSeconds:2,sendSeconds:20}});
  const step=()=>transaction(db,()=>takeStep(db,null,null,'boss','page'));
  assert.equal(step(),0);
  const data=JSON.parse(db.prepare("SELECT body FROM settings WHERE name='automationTraffic'").get().body);
  delete data.lastPageSample;
  delete data.sites.boss.lastPageSample;
  saveSetting(db,'automationTraffic',data);
  assert.equal(step(),5000);
  advance(5);
  t.mock.method(Math,'random',()=>0.25);
  assert.equal(step(),0);
  assert.equal(step(),5500);
});
