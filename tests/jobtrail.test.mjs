import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import {
  openStore, listPipeline, listJobs, saveJobs, saveResume, saveCompany, readProfile, savePreferences, saveGrant,
  saveMatches, reserveAction, finishAction, saveMessages, saveJobProgress, syncHistory, listHistory, saveSetting, saveFavorite,
  chats, saveChat, listMessages, listProgress,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { setting } from '../.agents/skills/jobtrail/scripts/core.mjs';
import { bossImporter, bossTime } from '../.agents/skills/jobtrail/scripts/boss-archive.mjs';
import { collectBossChats } from '../.agents/skills/jobtrail/scripts/boss-chat.mjs';
import { publicJobUrl } from '../.agents/skills/jobtrail/scripts/job-links.mjs';
import { readThreadMessage } from '../.agents/skills/jobtrail/scripts/platforms/index.mjs';
import { insights } from '../.agents/skills/jobtrail/scripts/insights.mjs';
import { dailyRoundReport, saveRoundReport } from '../.agents/skills/jobtrail/scripts/round-reports.mjs';
import { saveSearchBatch } from '../.agents/skills/jobtrail/scripts/search-batch.mjs';
import { saveThreadSettings } from '../.agents/skills/jobtrail/scripts/followups.mjs';
import { saveInterview, interviewTarget } from '../.agents/skills/jobtrail/scripts/interviews.mjs';
import { syncBossInterviews } from '../.agents/skills/jobtrail/scripts/boss-interviews.mjs';
import { supplement } from '../.agents/skills/jobtrail/scripts/supplement.mjs';
import { repairPlan, recordSync } from '../.agents/skills/jobtrail/scripts/repair.mjs';
import { monthlyFloor, detailPatch, readDetail } from '../.agents/skills/jobtrail/scripts/detail-page.mjs';
import { monthlyCeiling } from '../.agents/skills/jobtrail/scripts/salary.mjs';
import { jobWorkSchedule } from '../.agents/skills/jobtrail/scripts/work-schedule.mjs';
import { backupStore, restoreStore, listBackups } from '../.agents/skills/jobtrail/scripts/backup.mjs';
import { createDashboardServer } from '../dashboard/serve.mjs';
import { runDue } from '../dashboard/automation-service.mjs';
import { automationStatus, claimRun, finishRun, runContext, saveAutomation } from '../.agents/skills/jobtrail/scripts/automation.mjs';
import { resumePlatform } from '../.agents/skills/jobtrail/scripts/scheduler/limits.mjs';
import { codexLoginStatus } from '../.agents/skills/jobtrail/scripts/scheduler/executor.mjs';
import { saveActiveAccount } from '../.agents/skills/jobtrail/scripts/profile.mjs';
import { createMapService } from '../dashboard/map-service.mjs';
import { readSnapshot } from '../dashboard/snapshot.mjs';

function fixture(t) {
  const parent = resolve(tmpdir());
  const directory = mkdtempSync(join(parent, 'jobtrail-test-'));
  const db = openStore(DatabaseSync, directory, true);
  t.after(() => {
    if (db.isOpen) db.close();
    if (dirname(directory) === parent && basename(directory).startsWith('jobtrail-test-')) {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  return { db, directory };
}

function roundReport(directory, command, input, runId, flags = []) {
  const script = fileURLToPath(new URL('../.agents/skills/jobtrail/scripts/jobs.mjs', import.meta.url));
  return JSON.parse(execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, command,
    '--data-dir', directory, '--input', '-', ...(runId ? ['--run-id',runId] : []), ...flags], {
    input: JSON.stringify(input), encoding: 'utf8', windowsHide: true,
  }));
}

const base = { platform: 'boss', account: 'A' };
const thread = { ...base, threadId: 't', jobId: 'job' };
const listing = { platform: 'boss', id: 'job', title: '开发', company: '甲公司',
  description: '部署知识库', location: '东莞', monthlyMinCny: 12000, address: '横沥镇一号',
  url: 'https://www.zhipin.com/job_detail/job.html' };
const ago = days => new Date(Date.now() - days * 86400000).toISOString();
const jobs = (db, override = {}) => listJobs(db, null, override, []);
const rows = (db, params = {}) => listPipeline(db, null, null, [], params);
const history = { ...thread, eventAt: ago(8), evidence: '投递成功' };
const saved = { ...thread, checkedAt: ago(5), stage: 'waiting', readWithoutReply: true, evidence: '核对会话' };
const out = { ...thread, id: 'sent', direction: 'outgoing', sentAt: ago(6), text: '项目已上线' };
const message = { ...thread, kind: 'message', operation: 'follow-up:sent', authorization: 'selected', text: '补充说明' };
const resume = { label: '简历 A', facts: ['真实项目'], content: '已确认的经历' };
function automationFixture(t) {
  const { db, directory } = fixture(t);
  savePreferences(db, { locations:['东莞'], roles:['开发'], platforms:['boss','51job'], monthlyMinCny:10000 });
  const cv = saveResume(db, directory, resume);
  for (const platform of ['boss','51job']) saveActiveAccount(db, { platform, account:'A', evidence:'测试' });
  const input = automationStatus(db);
  input.config.activeHours={start:'00:00',end:'23:59'};
  input.config.progress.interval=30;
  input.config.enabled = true;
  return { db, directory, cv, input };
}

test('批量查进展按平台、账号和会话隔离，缺会话时按岗位取最近消息',t=>{
  const {db} = fixture(t);
  const alternate = { ...history, jobId:'other', threadId:undefined };
  syncHistory(db,[history,alternate]);
  saveMessages(db,[out,
    {...out,account:'B',direction:'incoming',id:'b'},
    {...out,platform:'51job',direction:'incoming',id:'c'},
    {...out,threadId:'second',direction:'incoming',id:'d'},
    {...out,threadId:'third',jobId:'other',direction:'incoming',id:'e'},
    {...out,threadId:'fourth',jobId:'other',direction:'incoming',id:'f',sentAt:ago(2)}]);
  const progress=listProgress(db,null,null,[],{});
  const first=progress.find(row=>row.jobId==='job');
  assert.equal(first.replyStatus,'unchecked');
  assert.equal(first.lastOutboundAt,out.sentAt);
  const [other]=listProgress(db,'boss','A',['other'],{replyStatus:'replied'});
  assert.equal(other.replyAt,listMessages(db,'boss','A','fourth')[0].sentAt);
});

test('看板自动求职按本机时间合并到点任务，同分钟不重复，登录失败可恢复', async t => {
  const { db, directory, input } = automationFixture(t);
  const monday = (h, m) => new Date(2026, 11, 21, h, m);
  const info = saveAutomation(db, input, monday(8, 59));
  assert.deepEqual(info.next, { at:monday(9,0).toISOString(), tasks:['progress','jobs'] });
  let attempts = 0;
  let now = monday(8, 59);
  const tick = () => runDue(directory, async work => {
    attempts++;
    assert.equal(claimRun(db, now), null);
    assert.match(work.prompt, /--run-id/);
    const { run, scope } = runContext(db, work.id, now);
    assert.deepEqual(scope.send, []);
    for (const platform of run.selected) for (const category of run.scopes) {
      recordSync(db,{ platform, account:'A', scope:category, checkedAt:now.toISOString(), note:'已核对',
        status: attempts < 3 && platform==='boss' && category!=='jobs' ? 'login':'complete' },work.id);
    }
  }, () => now);
  await tick();
  assert.equal(attempts,0);
  now = monday(9,0);
  const [a,b] = await Promise.all([tick(),tick()]);
  assert.equal(a.status,'partial');
  assert.equal(b,undefined);
  assert.equal(a.results.length,6);
  await tick();
  assert.equal(attempts,1);
  now = monday(9,30);
  await tick();
  assert.equal(automationStatus(db,now).issues.length,2);
  assert.deepEqual(automationStatus(db,now).runs[0].selected,['51job']);
  const boss=automationStatus(db,now).sites.find(s=>s.platform==='boss');
  assert.equal(boss.hold,'login');
  resumePlatform(db,{revision:info.revision,resumePlatform:'boss',heldAt:boss.heldAt},now);
  now = monday(10,0);
  assert.equal((await tick()).status,'complete');
  const recovered = automationStatus(db,now);
  assert.equal(recovered.issues.length,0);
  assert.equal(recovered.runs.length,3);
  assert.deepEqual(recovered.next, { at:monday(10,30).toISOString(), tasks:['progress'] });
  assert.equal(automationStatus(db,new Date(2026,11,26,8)).next.tasks.join(),'progress');
  assert.throws(()=>saveAutomation(db,input),/别处更新/);
  const paused = saveAutomation(db,{revision:recovered.revision,pause:true},now);
  assert.equal(paused.next,null);
  now = monday(14,0);
  await tick();
  assert.equal(attempts,3);
});

test('自动任务只接受当前运行的同步结果，换账号跳过，失败和中断可见', async t => {
  const { db, directory, input } = automationFixture(t);
  input.config.jobs.enabled=false;
  input.config.progress.interviews=false;
  const now = new Date(2026,11,21,9,0);
  saveAutomation(db,input,now);
  saveActiveAccount(db,{ ...base, account:'B', evidence:'已切换' });
  const result = await runDue(directory, async work=>{
    assert.deepEqual(runContext(db,work.id,now).scope.platforms,['51job']);
    recordSync(db,{ platform:'51job',account:'A',scope:'messages',status:'complete',checkedAt:now.toISOString(),note:'手动核对' });
  },()=>now);
  assert.deepEqual(result.results.map(r=>r.status), ['account','missing']);
  now.setMinutes(30);
  const failure = await runDue(directory,async()=>{throw new Error('私密内容');},()=>now);
  assert.equal(failure.results[1].status,'error');
  assert.doesNotMatch(JSON.stringify(automationStatus(db)),/私密内容/);
  now.setHours(10,0);
  const work = claimRun(db, now);
  assert.ok(work);
  now.setHours(11,0);
  assert.equal(claimRun(db,now),null);
  assert.equal(automationStatus(db,now).runs.find(r=>r.id===work.id).results[1].status,'interrupted');
  assert.ok(automationStatus(db,now).sites.find(s=>s.platform==='51job').nextAt>+now);
  now.setHours(13,0);
  assert.ok(claimRun(db,now));
  assert.equal(finishRun(db,work.id,null,now),null);
});

test('自动投递授权仅本轮可用，跨平台计数，暂停和换账号即失效',t=>{
  const { db, directory, cv, input } = automationFixture(t);
  const now = new Date();
  const hm = [now.getHours(),now.getMinutes()].map(n=>String(n).padStart(2,'0')).join(':');
  Object.assign(input.config.jobs,{apply:true,limit:1,times:[hm],days:'daily'});
  input.config.mode='custom';
  Object.assign(input.config.progress,{start:hm,end:hm,reply:false,followup:true});
  const savedPlan = saveAutomation(db,input,now);
  const {id} = claimRun(db,now);
  const plan = roundReport(directory,'schedule-plan',{},id);
  assert.deepEqual(plan.checks[0].authorized,['followup','apply']);
  assert.deepEqual(readProfile(db).applyGrants,[]);
  saveJobs(db,[listing]);
  const submit = { ...thread, kind:'apply', authorization:'standing', resumeId:cv.id,
    onlineResumeVersion:'v1', matchedRole:'开发', matchEvidence:'项目经历' };
  assert.throws(()=>reserveAction(db,submit),/缺少持续投递授权/);
  assert.throws(()=>reserveAction(db,{...submit,authorization:'selected'},id),/超出/);
  assert.throws(()=>reserveAction(db,{...message,authorization:'standing',operation:'reply:in'},id),/超出/);
  assert.equal(roundReport(directory,'reserve',submit,id).proceed,true);
  assert.throws(()=>reserveAction(db,{...submit,platform:'51job'},id),/自动求职每日投递上限/);
  saveActiveAccount(db,{...base, account:'B', evidence:'切换'});
  assert.deepEqual(runContext(db,id).scope.platforms,['51job']);
  saveAutomation(db,{pause:true,revision:savedPlan.revision});
  assert.throws(()=>reserveAction(db,{...submit,platform:'51job'},id),/暂停/);
  assert.equal(finishRun(db,id).status,'stopped');
  assert.deepEqual(automationStatus(db).issues,[]);
});

test('Codex 登录检查只返回固定提示，区分未安装、未登录和检查异常',async()=>{
  const fake=(error,output)=>codexLoginStatus('test-codex',(file,args,options,done)=>{
    assert.equal(file,'test-codex');
    assert.deepEqual(args,['login','status']);
    assert.ok(options.timeout>0 && options.windowsHide);
    done(error,'private-test-data',output+' private-test-data');
  });
  for (const [check,expected] of [
    [codexLoginStatus(null),'missing'], [fake(null,'Logged in'),'ready'],
    [fake({code:'ENOENT'},''),'missing'], [fake({code:1},'Not logged in'),'signed_out'],
    [fake({code:1},'failed to read config'),'unknown'], [fake({killed:true},'Not logged in'),'unknown'],
  ]) {
    const result=await check;
    assert.equal(result.status,expected);
    assert.doesNotMatch(JSON.stringify(result),/private-test-data/);
  }
});

test('启用前复查登录，未登录仍可存草稿和暂停，轮询不反复调用 CLI',async t=>{
  const {db,directory,input}=automationFixture(t);
  let checks=0;
  let signedIn=false;
  const checkLogin=async()=>{
    checks++;
    return signedIn ? {status:'ready',message:'已登录'} : {status:'signed_out',message:'请登录 Codex'};
  };
  const server=createDashboardServer(directory,{execute:async()=>null,checkLogin});
  server.removeAllListeners('plan-saved');
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const url=origin+'/api/profile/automation';
  const headers={origin,'content-type':'application/json','x-jobtrail-profile':'1'};
  const post=body=>fetch(url,{method:'POST',headers,body:JSON.stringify(body)});
  assert.equal((await fetch(url+'/codex')).status,403);
  assert.equal((await fetch(url,{headers})).status,200);
  const draft=await (await post({...input,config:{...input.config,enabled:false}})).json();
  assert.equal(draft.config.enabled,false);
  assert.equal(checks,0);
  assert.equal((await (await fetch(url+'/codex',{headers})).json()).status,'signed_out');
  input.revision=draft.revision;
  const blocked=await post(input);
  assert.equal(blocked.status,400);
  assert.match((await blocked.json()).error,/请登录 Codex/);
  assert.equal(automationStatus(db).revision,draft.revision);
  signedIn=true;
  const saved=await (await post(input)).json();
  assert.equal(saved.config.enabled,true);
  signedIn=false;
  assert.equal((await post({revision:saved.revision,pause:true})).status,200);
  assert.equal(automationStatus(db).config.enabled,false);
  assert.equal(checks,3);
});

test('自动求职接口限制来源、校验表单，Skill 与看板共用同一个计划',async t=>{
  const { db,directory,input } = automationFixture(t);
  const server = createDashboardServer(directory,{execute:async()=>null});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin = 'http://127.0.0.1:'+server.address().port;
  const url = origin + '/api/profile/automation';
  const headers = {origin,'content-type':'application/json','x-jobtrail-profile':'1'};
  const post = body=>fetch(url,{method:'POST',headers,body:JSON.stringify(body)});
  assert.equal((await fetch(url)).status,403);
  assert.equal((await fetch(url,{headers:{...headers,origin:'https://example.org'}})).status,403);
  assert.equal((await (await fetch(url,{headers})).json()).config.enabled,false);
  let wakeups=0;
  server.on('plan-saved',()=>wakeups++);
  const stopped=await (await post({setOutbound:{paused:true}})).json();
  assert.equal(stopped.outbound.paused,true);
  assert.deepEqual(roundReport(directory,'outbound',{}),stopped.outbound);
  assert.equal(roundReport(directory,'outbound-save',{...stopped.outbound,paused:false}).paused,false);
  assert.equal(wakeups,0);
  const paced=await (await post({intervals:{revision:null,values:{pageSeconds:4,sendSeconds:18,jitterSeconds:3}}})).json();
  assert.equal(paced.config.enabled,false);
  assert.equal(paced.revision,null);
  assert.equal(paced.limits.pageSeconds,4);
  assert.deepEqual(roundReport(directory,'intervals',{}),paced.pacing);
  assert.equal((await post({intervals:{revision:null,reset:true}})).status,400);
  assert.equal((await post({intervals: paced.pacing,config:input.config})).status,400);
  const custom=roundReport(directory,'intervals-save',{revision:paced.pacing.revision,values:{crossPlatformSeconds:1}});
  assert.deepEqual(custom.values,{pageSeconds:4,crossPlatformSeconds:1,sendSeconds:18,jitterSeconds:3});
  assert.deepEqual((await (await fetch(url,{headers})).json()).pacing,custom);
  assert.equal(wakeups,0);
  input.config.progress.interval=0;
  assert.equal((await post(input)).status,400);
  input.config.progress.interval=15;
  input.config.jobs.times=['25:61'];
  assert.equal((await post(input)).status,400);
  input.config.jobs.times=['08:30'];
  input.config.enabled=false;
  const saved = await (await post(input)).json();
  assert.equal(saved.config.jobs.times[0],'08:30');
  assert.equal(roundReport(directory,'automation',{}).revision,saved.revision);
  saveActiveAccount(db,{...base,account:'B',evidence:'切换'});
  saved.config.enabled=true;
  assert.equal((await post(saved)).status,400);
  const current = automationStatus(db);
  current.config.enabled=true;
  const started = roundReport(directory,'automation-save',current);
  assert.equal((await (await fetch(url,{headers})).json()).config.enabled,true);
  assert.equal((await post({revision:started.revision,pause:true})).status,200);
});

test('根据已确认的聊天登记面试，同一场不重复，时间冲突保留原记录',t=>{
  const {db,directory} = automationFixture(t);
  saveJobs(db,[listing]);
  syncHistory(db,[history]);
  const event = {...thread,date:'2026-12-28',time:'14:00',evidence:'双方已确认面试时间'};
  const entry = roundReport(directory,'interview-save',event);
  assert.equal(entry.status,'scheduled');
  assert.equal(roundReport(directory,'interview-save',event).id,entry.id);
  assert.throws(()=>roundReport(directory,'interview-save',{...event,time:'16:00'}));
  assert.equal(roundReport(directory,'interviews',{}).length,1);
});

test('从看板开启到点计划，模拟执行器通过 Skill 登记回复和运行结果，恢复备份保持暂停', async t=>{
  const {db,directory,input} = automationFixture(t);
  input.config.jobs.enabled=false;
  input.config.platforms=['boss'];
  Object.assign(input.config.progress,{start:'00:00',end:'23:59',interval:15,reply:true,interviews:false});
  input.config.mode='custom';
  saveJobs(db,[listing]);
  syncHistory(db,[history]);
  saveMessages(db,[{...out,direction:'incoming',id:'last'}]);
  let calls=0;
  const server=createDashboardServer(directory,{execute:async ({id})=>{
    calls++;
    roundReport(directory,'activity-save',{platform:'boss',step:'reply'},id);
    const reply={...message,operation:'reply:last',authorization:'standing'};
    const action=roundReport(directory,'reserve',reply,id);
    if (!action.proceed) throw new Error('未授权');
    roundReport(directory,'finish',{id:action.id,actionUid:action.actionUid,status:'verified',evidence:'模拟回执'},id);
    const sync={...base,scope:'messages',status:'complete',checkedAt:ago(0),note:'模拟核对'};
    roundReport(directory,'sync-save',sync,id);
    recordSync(db,{...sync,status:'partial',checkedAt:ago(0)});
  }});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const now = new Date();
  input.config.progress.start=[now.getHours(),now.getMinutes()].map(n=>String(n).padStart(2,'0')).join(':');
  const response=await fetch(origin+'/api/profile/automation',{method:'POST',
    headers:{origin,'x-jobtrail-profile':'1','content-type':'application/json'},body:JSON.stringify(input)});
  assert.equal(response.status,200);
  assert.equal(calls,1);
  const [run]=automationStatus(db).runs;
  assert.equal(run.status,'complete');
  assert.equal(run.sent,1);
  assert.deepEqual(readProfile(db).replyGrants,[]);
  const logs=roundReport(directory,'run-log',{runId:run.id});
  assert.equal(logs.events.filter(row=>row.kind==='ai').length,1);
  assert.ok(logs.events.some(e=>e.title==='回复来信已核实'));
  assert.ok(!JSON.stringify(logs).includes(message.text));
  const {id}=await backupStore(directory);
  await restoreStore(directory,{id,confirm:true});
  assert.equal(automationStatus(db).config.enabled,false);
  assert.deepEqual(roundReport(directory,'run-log',{runId:run.id}),logs);
});

test('会话按原顺序和标识归档，保留已处理锚点，系统提示不产生待回复，补更早消息不改变末条',t=>{
  const {db}=fixture(t);
  const hr={id:'old',direction:'incoming',text:'方便聊聊吗？'};
  saveMessages(db,[{...thread,...hr,observedAt:ago(3)}]);
  saveThreadSettings(db,{...thread,handledId:hr.id});
  const messages=[
    {id:'11',direction:'outgoing',text:'我做过类似项目。',read:true,dateLabel:'昨天'},
    {...hr,id:'12'},{id:'13',direction:'system',text:'对方请求简历'},
  ];
  const item={...thread,observedAt:ago(2),nativeIds:true,coverage:'visible',company:'甲公司',messages};
  const saved=saveChat(db,item);
  assert.equal(saved.added,2);
  assert.equal(saved.systemAdded,1);
  assert.equal(saved.incomingAdded,0);
  assert.equal(saveChat(db,item).added,0);
  assert.equal(saveChat(db,{...item,observedAt:ago(4)}).stale,true);
  const page={...thread,coverage:'earlier',messages:[{...hr,id:'10'},messages[0]]};
  assert.throws(()=>saveChat(db,{...page,beforeId:'12'}),/最早/);
  assert.equal(saveChat(db,{...page,beforeId:'11'}).added,1);
  const [row]=chats(db);
  assert.equal(row.coverage,'visible');
  assert.deepEqual(row.messages.map(m=>m.id),['10','11','old','13']);
  assert.equal(row.messages[2].sourceId,'12');
  assert.equal(row.messages[1].read,true);
  assert.equal(row.needsReply,false);
  assert.equal(listMessages(db).at(-1).id,'old');
  assert.throws(()=>saveChat(db,{...thread,messages:[messages[0],messages[0]]}),/重复/);
  assert.throws(()=>saveChat(db,{...thread,messages:[{...hr,id:'14'},{...hr,id:'11'}]}),/方向/);
  assert.equal(chats(db)[0].count,4);
  saveMessages(db,[{...thread,...hr,id:'12'},{...thread,...hr,id:'14'}]);
  assert.equal(chats(db)[0].count,5);
  assert.equal(chats(db)[0].needsReply,true);
});

test('BOSS 可见消息按账号匹配原生 ID，旧会话不按同名 HR 混合，时间标签不强行补齐',t=>{
  const {db}=fixture(t);
  const observedAt='2026-01-02T05:00:00Z';
  assert.equal(bossTime('12-31 20:32',observedAt),'2025-12-31T12:32:00.000Z');
  assert.equal(bossTime('昨天 14:18',observedAt),'2026-01-01T06:18:00.000Z');
  for(const label of ['10:00','今天 19:00','12-32 10:00','02-01 12:00']) assert.equal(bossTime(label,observedAt),null);
  const id='11111111111111';
  const one={id,direction:'outgoing',text:'您好'};
  saveMessages(db,[{...thread,...one,observedAt}]);
  const archive={company:'甲公司',recruiter:'李女士',title:'研发',observedAt,partial:true,
    messages:[one,{id:'22222222222222',direction:'incoming',dateLabel:'10:00',text:'你好'}]};
  const save=bossImporter(db,'A');
  assert.equal(save(archive).incomingAdded,1);
  assert.equal(save(archive).skip,'duplicate-thread');
  assert.equal(bossImporter(db,'A')(archive).added,0);
  const [row]=chats(db);
  assert.equal(row.threadId,thread.threadId);
  assert.equal(row.messages.at(-1).sentAt,null);
  assert.equal(row.coverage,'partial');
  assert.equal(row.recruiter,archive.recruiter);
  assert.equal(save({...archive,messages:[{...one,id:'33333333333333'}]}).added,1);
  assert.equal(chats(db).length,2);
  assert.equal(bossImporter(db,'B')(archive).added,2);
  assert.equal(chats(db).length,3);
});

test('未核实未读列表或出现新未读时，BOSS 采集器不会打开联系人',async ()=>{
  let calls=0;
  const page={evaluate(){calls++;return {stop:'unread'}}};
  await assert.rejects(collectBossChats(page,{},assert.fail),/未读/);
  assert.equal(calls,0);
  const result=await collectBossChats(page,{unreadChecked:true},assert.fail);
  assert.equal(result.stop,'unread');
  assert.equal(result.saved,0);
  assert.equal(calls,1);
});

test('按列表真实日期排列，补录的时间不替代发信时间，跨年时保持日期正确',t=>{
  const {db}=fixture(t);
  const save=bossImporter(db,'A');
  for(const [id,dateLabel,observedAt] of [
    ['10000000001','昨天','2026-01-03T01:00:00Z'],
    ['10000000002','12月23日','2026-01-03T02:00:00Z'],
    ['10000000003','01月01日','2026-01-03T03:00:00Z'],
  ]) save({company:'示例公司',recruiter:'李女士',dateLabel,observedAt,
    messages:[{id,direction:'outgoing',text:'我做过类似的项目'}]});
  assert.deepEqual(chats(db).map(t=>t.lastDay),['2026-01-02','2026-01-01','2025-12-23']);
  assert.ok(listMessages(db).every(m=>m.sentAt===null));
});

test('招呼分类只用于首次联系，归档只显示已确认发送，重叠凭据只匹配一条同文气泡',t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date().setHours(12,0,0,0)});
  const {db}=fixture(t);
  saveJobs(db,[listing]);
  const opening={...message,operation:'first',greetingStyle:'problem'};
  assert.throws(()=>reserveAction(db,{...opening,text:'我做过{项目}'}),/占位符/);
  assert.throws(()=>reserveAction(db,{...opening,operation:'reply:msg'}),/首次/);
  const pending=reserveAction(db,opening);
  assert.equal(chats(db).length,0);
  finishAction(db,{id:pending.id,actionUid:pending.actionUid,status:'verified',evidence:'发送成功',eventAt:ago(2)});
  assert.equal(chats(db)[0].messages[0].source,'verified');
  assert.equal(chats(db)[0].messages[0].variant,'解决难题');
  t.mock.timers.tick(32_000);
  const second=reserveAction(db,{...message,operation:'second'});
  finishAction(db,{id:second.id,actionUid:second.actionUid,status:'verified',evidence:'发送成功',eventAt:ago(1)});
  const bubble={id:'x',direction:'outgoing',text:message.text};
  saveChat(db,{...thread,messages:[bubble]});
  assert.equal(chats(db)[0].outgoing,2);
  saveChat(db,{...thread,messages:[bubble,{...bubble,id:'y'}]});
  const [row]=chats(db);
  assert.equal(row.outgoing,2);
  assert.equal(row.messages[0].variant,'解决难题');
  assert.ok(row.messages.every(m=>!m.source));
});

test('四个平台的详情链接保留岗位 ID，剔除参数、跨域与错配', () => {
  for (const [p,id,url] of [
    ['51job','19','https://jobs.51job.com/all/19.html'],
    ['boss','job',listing.url],
    ['liepin','42','https://www.liepin.com/job/42.shtml'],
    ['zhaopin','CC_1','https://www.zhaopin.com/jobdetail/CC_1.htm'],
  ]) {
    assert.equal(publicJobUrl(url + '?session=private#top',p,id),url);
    assert.equal(publicJobUrl(url,p,'wrong'),null);
  }
  for (const value of ['https://www.zhaopin.com.evil.com/jobdetail/a.htm','http://jobs.51job.com/all/1.html',
    'https://x:y@www.zhipin.com/job_detail/job.html','https://www.liepin.com/zhaopin/']) {
    assert.equal(publicJobUrl(value),null);
  }
});

test('以真实工作地址算距离，保留手动标记优先级，支持本轮筛选', t => {
  const { db, directory } = fixture(t);
  const map = createMapService(directory);
  map.saveHome({ lat: 23, lng: 114 });
  savePreferences(db,{ maxDistanceKm: 10, preferredDistanceKm: 3, preferredAreas: ['横沥镇'] });
  saveJobs(db,[{...listing, workplaceCoordinates: [{ lat: 23.02, lng: 114, crs: 'wgs84' }]}]);
  const [j] = jobs(db);
  assert.ok(Math.abs(j.screen.distanceKm - 2.224) < 0.01);
  assert.equal(j.screen.preferredArea,true);
  assert.equal(j.screen.nearby,true);
  assert.equal(jobs(db,{ excludedAreas:['横沥镇'] })[0].screen.status,'excluded');
  const place = readSnapshot(directory).workplaceJobs[0].places[0];
  map.pinWorkplace(place, { lat: 23.2, lng: 114 });
  assert.equal(jobs(db)[0].screen.status,'excluded');
  assert.throws(() => reserveAction(db,{ ...thread,kind:'apply',authorization:'selected' }),/距离/);
  assert.throws(() => reserveAction(db,{ ...message,operation:'first-chat' }),/距离/);
  saveJobs(db,[{ ...listing, address:'新地址' }]);
  assert.equal(jobs(db)[0].screen.distanceKm,null);
  assert.equal(jobs(db)[0].screen.status,'review');
  assert.equal(jobs(db,{unknownDistance:'keep'})[0].screen.status,'eligible');
  assert.equal(jobs(db,{unknownDistance:'exclude'})[0].screen.status,'excluded');
  assert.throws(()=>savePreferences(db,{preferredDistanceKm:12}),/优先/);
  assert.equal(readProfile(db).preferences.preferredDistanceKm,3);
});

test('黑名单排除，撤回后恢复。下架凭据不被旧状态覆盖', t => {
  const { db } = fixture(t);
  saveJobs(db,[listing]);
  saveCompany(db,{ name:'甲 公 司',mode:'blocked',reason:'interview_failed' });
  assert.deepEqual(saveCompany(db,{ name:'甲公司',mode:'blocked' }),[
    { name:'甲公司',mode:'blocked',reason:'interview_failed' },
  ]);
  assert.equal(jobs(db)[0].screen.status,'excluded');
  assert.throws(()=>reserveAction(db,{ ...message,operation:'first' }),/黑名单/);
  assert.throws(()=>reserveAction(db,{ ...thread,kind:'apply',authorization:'selected' }),/黑名单/);
  saveCompany(db,{name:'甲公司',mode:'remove'});
  assert.equal(jobs(db)[0].screen.status,'eligible');
  const validity = (status,days) => ({platform:'boss',id:'job',availability:{status,evidence:'岗位状态',checkedAt:ago(days)}});
  saveJobs(db,[validity('closed',1),validity('open',2)]);
  assert.equal(jobs(db)[0].availability.status,'closed');
  assert.equal(jobs(db)[0].screen.status,'excluded');
});

test('匹配分析不重写采集时间，换简历或改 JD 后过期', t => {
  const { db, directory } = fixture(t);
  const version = saveResume(db,directory,resume);
  saveJobs(db,[listing]);
  const first = jobs(db)[0];
  const input = { platform:'boss',id:'job',resumeId:version.id,level:'high',role:'开发',strengths:['知识库'],reason:'有落地经验',advice:'优先' };
  saveMatches(db,[input]);
  assert.equal(jobs(db)[0].lastSeen,first.lastSeen);
  assert.equal(jobs(db)[0].matchStale,false);
  saveJobs(db,[{...listing,description:'架构设计'}]);
  assert.equal(jobs(db)[0].matchStale,true);
  saveMatches(db,[input]);
  saveResume(db,directory,{...resume,label:'另一份简历'});
  assert.equal(jobs(db)[0].matchStale,true);
  assert.throws(()=>saveMatches(db,[input]),/当前简历/);
});

test('已授权代投只登记一次，已确认投递保留简历与独立读况', t => {
  const { db, directory } = fixture(t);
  savePreferences(db,{locations:['东莞'],roles:['开发'],platforms:['boss'],monthlyMinCny:10000});
  saveGrant(db,{...base,enabled:true,maxPerDay:1});
  const version = saveResume(db,directory,resume);
  saveJobs(db,[listing,{...listing,id:'job2'}]);
  const submit = { ...thread,kind:'apply',authorization:'standing',resumeId:version.id,
    onlineResumeVersion:'v1',matchedRole:'开发',matchEvidence:'知识库部署' };
  const action = reserveAction(db,submit);
  assert.equal(action.proceed,true);
  assert.equal(reserveAction(db,submit).proceed,false);
  finishAction(db,{id:action.id,actionUid:action.actionUid,status:'verified',evidence:'投递成功',eventAt:ago(1)});
  assert.equal(rows(db)[0].stage,'waiting');
  assert.equal(reserveAction(db,submit).proceed,false);
  assert.throws(()=>reserveAction(db,{...submit,jobId:'job2'}),/上限/);
  saveJobProgress(db,[{...saved,stage:'interview',checkedAt:ago(0)}]);
  assert.equal(rows(db)[0].stage,'interview');
  assert.equal(rows(db)[0].readWithoutReply,true);
  assert.equal(listHistory(db,null,null,[]).length,1);
});

test('pending 命令与看板展示同一条核实指引，隐藏简历和操作正文',t=>{
  const {db,directory}=fixture(t);
  saveJobs(db,[listing]);
  const cv=saveResume(db,directory,resume);
  const {id,actionUid}=reserveAction(db,{...thread,kind:'apply',authorization:'selected',resumeId:cv.id,onlineResumeVersion:'私有简历版本'});
  const pending=(...flags)=>roundReport(directory,'pending',{},null,flags);
  const [item]=pending('--platform','boss','--account','A','--job','job');
  assert.equal(item.id,id);
  assert.equal(item.actionUid,actionUid);
  assert.equal(item.jobId,'job');
  assert.equal(item.stage,'reserved');
  assert.doesNotMatch(JSON.stringify(item),/私有简历版本|部署知识库|resumeId/);
  assert.deepEqual(pending('--account','B'),[]);
  assert.deepEqual(pending('--job','other'),[]);
  const event=readSnapshot(directory).events.find(row=>row.id===id);
  assert.equal(event.recovery.hint,item.hint);
  assert.equal(event.recovery.account,undefined);
  finishAction(db,{id,actionUid,status:'failed',evidence:'核实未点击'});
  assert.deepEqual(pending(),[]);
  assert.equal(readSnapshot(directory).events.find(row=>row.id===id).recovery,undefined);
});

test('同岗位的正式投递回执待核实时，即使聊天发过简历也暂停跟进，核实后恢复',t=>{
  const {db,directory}=fixture(t);
  saveJobs(db,[listing]);
  const cv=saveResume(db,directory,resume);
  const {id,actionUid}=reserveAction(db,{...thread,kind:'apply',authorization:'selected',resumeId:cv.id,onlineResumeVersion:'测试版'});
  syncHistory(db,[{...history,kind:'resume_sent'}]);
  saveJobProgress(db,[saved]);
  saveMessages(db,[out]);
  const [item]=rows(db);
  assert.equal(item.pendingApplication,true);
  assert.equal(item.pendingMessage,false);
  assert.equal(item.followupReady,false);
  assert.match(item.followupReason,/投递结果待核实/);
  assert.throws(()=>reserveAction(db,message),/投递结果待核实/);
  finishAction(db,{id,actionUid,status:'failed',evidence:'平台已确认未提交'});
  assert.equal(rows(db)[0].followupReady,true);
});

test('仅开聊的岗位按当前硬条件筛选跟进，保留已实际投递的跟进',t=>{
  const {db}=fixture(t);
  saveJobs(db,[listing]);
  syncHistory(db,[{...history,kind:'contact',evidence:'我方发起会话',initiatedByUser:true}]);
  saveJobProgress(db,[saved]);
  saveMessages(db,[out]);
  assert.equal(rows(db)[0].followupReady,true);
  savePreferences(db,{locations:['广州']});
  const [excluded]=rows(db);
  assert.equal(excluded.followupReady,false);
  assert.match(excluded.followupReason,/工作地点不符/);
  assert.throws(()=>reserveAction(db,message),/工作地点不符/);
  syncHistory(db,[{...history,kind:'apply'}]);
  assert.equal(rows(db)[0].followupReady,true);
});

test('跟进按会话、发信日期和已确认次数筛选，拦截暂停、待核实和已回复', t => {
  const { db } = fixture(t);
  saveJobs(db,[listing]);
  syncHistory(db,[history]);
  saveJobProgress(db,[saved]);
  saveMessages(db,[out]);
  assert.equal(rows(db)[0].followupReady,true);
  assert.equal(rows(db,{override:{followupDays:8}})[0].followupReady,false);
  saveThreadSettings(db,{ ...thread, stopped:true });
  assert.throws(()=>reserveAction(db,message),/暂停/);
  saveThreadSettings(db,{ ...thread, stopped:false });
  const action=reserveAction(db,message);
  assert.equal(rows(db)[0].followupReady,false);
  assert.equal(reserveAction(db,{...message,operation:'different'}).proceed,false);
  finishAction(db,{id:action.id,actionUid:action.actionUid,status:'verified',evidence:'已发送',eventAt:ago(4)});
  assert.equal(rows(db)[0].followupCount,1);
  assert.equal(rows(db,{override:{maxFollowups:1}})[0].followupReady,false);
  saveMessages(db,[{ ...out,id:'question',direction:'incoming',sentAt:ago(1) }]);
  const [entry] = rows(db);
  assert.equal(entry.needsReply,true);
  assert.equal(entry.followupReady,false);
  assert.equal(entry.stage,'talking');
  assert.equal(entry.readWithoutReply,false);
  saveThreadSettings(db,{...thread,handledId:'question'});
  assert.equal(rows(db)[0].needsReply,false);
});

test('定时计划默认只汇报，按最新账号和授权重算发送范围', t => {
  const { db, directory } = fixture(t);
  const plan = input => roundReport(directory, 'schedule-plan', input);
  assert.deepEqual(plan({}).scope.send, []);
  savePreferences(db, { platforms: ['boss'] });
  const grant = { platform: 'boss', account: 'private-account', kind: 'reply', enabled: true };
  saveGrant(db, grant);
  const input = { tasks: ['jobs', 'messages'], send: ['reply', 'apply'] };
  assert.deepEqual(plan(input).checks[0].authorized, []);
  roundReport(directory, 'account-save', { ...grant, evidence: '已核对' });
  assert.deepEqual(plan({}).checks[0].authorized, []);
  const result = plan(input);
  assert.deepEqual(result.scope.tasks, ['messages', 'jobs']);
  assert.deepEqual(result.checks, [{ platform: 'boss', accountKnown: true, authorized: ['reply'] }]);
  assert.doesNotMatch(result.prompt, /private-account/);
  roundReport(directory, 'account-save', { platform: 'boss', account: 'other', evidence: '切换账号' });
  assert.deepEqual(plan(result.scope).checks[0].authorized, []);
  roundReport(directory, 'account-save', { ...grant, evidence: '切回原账号' });
  assert.deepEqual(plan(result.scope).checks[0].authorized, ['reply']);
  saveGrant(db, { ...grant, enabled: false });
  assert.deepEqual(plan(result.scope).checks[0].authorized, []);
  assert.throws(() => plan({ tasks: ['messages'], send: ['apply'] }));
  assert.throws(() => plan({ tasks: [] }));
  assert.throws(() => plan({ platform: 'boss' }));
});

test('持续跟进需要独立授权，不能用临时间隔或自动回复授权替代', t => {
  const { db } = fixture(t);
  saveJobs(db, [listing]);
  syncHistory(db, [history]);
  saveJobProgress(db, [saved]);
  saveMessages(db, [out]);
  const automatic = { ...message, authorization: 'standing' };
  const grant = { ...base, kind: 'followup', enabled: true };
  saveGrant(db, { ...grant, kind: 'reply' });
  saveGrant(db, { ...grant, account: 'B' });
  assert.throws(() => reserveAction(db, automatic), /自动跟进授权/);
  saveGrant(db, grant);
  assert.throws(() => reserveAction(db, { ...automatic, override: { followupDays: 0 } }), /间隔/);
  saveGrant(db, { ...grant, enabled: false });
  assert.throws(() => reserveAction(db, automatic), /自动跟进授权/);
  saveGrant(db, { ...grant, kind: 'reply', enabled: false });
  saveGrant(db, grant);
  assert.equal(reserveAction(db, automatic).proceed, true);
  assert.equal(reserveAction(db, automatic).proceed, false);
});

test('未标时间的多条消息按顺序处理，明确拒绝时禁止自动回复', t => {
  const { db } = fixture(t);
  saveGrant(db,{ ...base,kind:'reply',enabled:true });
  saveMessages(db,[{...out,direction:'incoming',id:'1',sentAt:null},{...out,id:'2',sentAt:null}]);
  const reply = { ...message,authorization:'standing',operation:'reply:1' };
  assert.throws(()=>reserveAction(db,reply),/最新/);
  saveMessages(db,[{...out,direction:'incoming',id:'3',sentAt:null}]);
  saveJobProgress(db,[{...saved,stage:'rejected'}]);
  assert.throws(()=>reserveAction(db,{...reply,operation:'reply:3'}),/拒绝/);
});

test('回复率只使用已核实样本，不重复计算同岗位两种发简历动作', t => {
  const { db } = fixture(t);
  syncHistory(db,[history,{...history,kind:'resume_sent'},{...history,jobId:'other',threadId:'other'}]);
  assert.equal(insights(db).effectiveness.total.replyRate,null);
  saveMessages(db,[{ ...out,direction:'incoming' }]);
  const result = insights(db).effectiveness.total;
  assert.equal(result.count,2);
  assert.equal(result.known,1);
  assert.equal(result.unknown,1);
  assert.equal(result.replyRate,1);
  saveJobProgress(db,[{...saved,stage:'interview'}]);
  const report = insights(db).effectiveness;
  assert.equal(report.total.interviewRate,0.5);
  for (const field of ['platform','role','salary','area']) assert.equal(report[field][0].interviewRate,0.5);
  assert.equal(report.platform.at(-1).interviewRate,null);
  assert.equal(report.total.replyRate,1);
  recordSync(db,{...base,scope:'history',status:'complete',checkedAt:ago(2),note:'核实历史'});
  recordSync(db,{...base,scope:'history',status:'blocked',checkedAt:ago(1),note:'验证页'});
  assert.ok(insights(db).summary.syncs[0].lastCompleteAt);
});

test('收藏独立于采集记录和动作，区分平台、保持幂等、更换公司不继承', t => {
  const { db,directory } = fixture(t);
  saveJobs(db,[{...listing,favoriteAt:'forged'},{...listing,platform:'liepin'}]);
  const old=listJobs(db,'boss',{},[])[0];
  assert.equal(old.favoriteAt,undefined);
  const mark={platform:'boss',id:'job',favorite:true};
  const result=saveFavorite(db,mark);
  assert.deepEqual(saveFavorite(db,mark),result);
  assert.equal(listJobs(db,'boss',{},[])[0].lastSeen,old.lastSeen);
  assert.equal(listJobs(db,'liepin',{},[])[0].favoriteAt,undefined);
  assert.equal(rows(db).length,0);
  saveJobs(db,[{...listing,favoriteAt:null,title:'岗位改名'}]);
  const card=readSnapshot(directory).workplaceJobs.find(job=>job.platform==='boss');
  assert.equal(card.favoriteAt,result.favoriteAt);
  assert.equal(card.title,'岗位改名');
  assert.throws(()=>saveFavorite(db,{...mark,company:'错误公司'}),/公司/);
  assert.throws(()=>saveFavorite(db,{...mark,favorite:'false'}));
  saveJobs(db,[{...listing,company:'另一家公司'}]);
  assert.equal(insights(db).summary.favorites,0);
});

test('新匹配排除已跟踪、过期和未选平台，摘要、看板与已收藏一致', t => {
  const {db,directory}=fixture(t);
  const version=saveResume(db,directory,resume);
  savePreferences(db,{platforms:['boss']});
  const sample=[listing,{...listing,id:'other'},{...listing,platform:'liepin'}];
  saveJobs(db,sample);
  saveFavorite(db,{platform:'boss',id:'job',favorite:true});
  saveMatches(db,sample.map(({platform,id})=>({platform,id,resumeId:version.id,level:'medium',role:'开发',
    reason:'测试',advice:'核实',strengths:[]})));
  syncHistory(db,[{...history,jobId:'other'}]);
  const snapshot=readSnapshot(directory);
  assert.equal(snapshot.summary.newMatched,1);
  assert.equal(snapshot.summary.favorites,1);
  assert.deepEqual(snapshot.workplaceJobs.filter(j=>j.newMatched).map(j=>[j.platform,j.id]),[['boss','job']]);
  saveResume(db,directory,{...resume,content:'新正文'});
  assert.equal(insights(db).summary.newMatched,0);
  assert.equal(insights(db).summary.newEligible,1);
});

test('本轮找岗统计核对实际条目、入库回执、去重及初筛和最终匹配数量', t => {
  const { db, directory } = fixture(t);
  const cv = saveResume(db, directory, resume);
  savePreferences(db, { locations: ['东莞'], platforms: ['boss'], monthlyMinCny: 10000 });
  saveJobs(db, [{ ...listing, id: 'old' }, { ...listing, id: 'unrecorded' }]);
  const first = saveJobs(db, [
    { ...listing, id: 'old' }, { ...listing, id: 'a' }, { ...listing, id: 'a' },
    { ...listing, id: 'hard-low', monthlyMinCny: 8000 }, { ...listing, id: 'hard-review', monthlyMinCny: null },
    { ...listing, id: 'sem-excluded' }, { ...listing, id: 'sem-review' }, { ...listing, id: 'unassessed' },
  ]);
  assert.equal(first.receipts[0].wasNew, false);
  assert.deepEqual(first.receipts.filter(row => row.id === 'a').map(row => row.wasNew), [true, false]);
  const second = saveJobs(db, [
    { platform: 'boss', id: 'a', description: '补充详情' },
    { ...listing, platform: '51job', id: 'a', location: '深圳', url: null }, { ...listing, id: 'repair-only' },
  ]);
  saveMatches(db, [{ platform: 'boss', id: 'unassessed', resumeId: cv.id, role: '开发', level: 'high',
    strengths: ['相关经验'], reason: '旧评估', advice: '查看' }]);

  const check = (id, status, reason, platform = 'boss') => ({ platform, id, status, reason });
  const input = {
    observed: { boss: ['old', 'a', 'a', 'hard-low', 'hard-review', 'sem-excluded', 'sem-review', 'unassessed', 'unrecorded', null, 'a'],
      '51job': ['a', 'a'], liepin: [] },
    receipts: [...first.receipts, ...second.receipts],
    assessments: [
      check('old', 'matched', '职责匹配'), check('a', 'matched', '职责匹配'),
      check('hard-low', 'matched', '职责匹配'), check('hard-review', 'matched', '职责匹配'),
      check('sem-excluded', 'excluded', '岗位方向不符'), check('sem-review', 'review', '出差频率待核实'),
      check('unrecorded', 'matched', '职责匹配'), check('a', 'matched', '职责匹配', '51job'),
    ],
    override: { locations: ['东莞', '深圳'], platforms: ['boss', '51job'] },
  };
  const report = roundReport(directory, 'search-report', input);
  const { exclusionReasons, reviewCategories, ...counts } = report.total;
  assert.deepEqual(counts, {
    found: 13, duplicates: 3, missingId: 1, unique: 9, added: 7, existing: 1, unrecorded: 1,
    initial: { eligible: 6, review: 1, excluded: 1, already: 0, unscreened: 1 },
    final: { matched: 3, review: 2, excluded: 2, already: 0, unassessed: 2 }, newMatched: 2, reviewAllowed:0,
  });
  assert.deepEqual(Object.fromEntries(exclusionReasons.map(({ reason, count }) => [reason, count])), {
    薪资下限不足: 1, 岗位方向不符: 1,
  });
  assert.deepEqual(reviewCategories,[{label:'薪资',count:1},{label:'地点与距离',count:1}]);
  assert.deepEqual(report.platforms.map(row => [row.platform, row.found, row.duplicates, row.final.matched]).sort(),
    [['51job', 2, 1, 1], ['boss', 11, 2, 2], ['liepin', 0, 0, 0]]);
  assert.deepEqual(readProfile(db).preferences.locations, ['东莞']);
});

test('待核实原因按岗位和分类分别计数，保留硬条件与模型的多个未确认项', t => {
  const {db,directory}=fixture(t);
  savePreferences(db,{locations:['东莞'],platforms:['boss'],monthlyMinCny:10000,
    schedule:{accepted:['double_weekend'],preferred:'double_weekend'}});
  const receipts=saveJobs(db,[{...listing,id:'both',monthlyMinCny:null,workSchedule:'unknown'},
    {...listing,id:'schedule',workSchedule:'unknown'}, {...listing,id:'match',workSchedule:'double_weekend'}]).receipts;
  const result=roundReport(directory,'search-report',{roundId:'review-reasons',observed:{boss:['both','schedule','match']},receipts,
    assessments:[{platform:'boss',id:'both',status:'review',reason:'作息和薪资需确认'},
      {platform:'boss',id:'match',status:'review',reason:'详情尚待确认',reviewCategories:['岗位匹配','公司条件']}]});
  assert.equal(result.total.final.review,3);
  assert.deepEqual(result.total.reviewCategories,[{label:'作息',count:2},{label:'薪资',count:1},
    {label:'公司条件',count:1},{label:'岗位匹配',count:1}]);
  const snapshot=readSnapshot(directory);
  assert.deepEqual(snapshot.dailyReport.search.total.reviewCategories,result.total.reviewCategories);
  assert.deepEqual(snapshot.workplaceJobs.find(row=>row.id==='both').searchHistory[0].reviewCategories,['作息','薪资']);
  assert.deepEqual(snapshot.workplaceJobs.find(row=>row.id==='match').searchHistory[0].reviewCategories,['公司条件','岗位匹配']);
});

test('待核实投递遵循所有已选分类，明确不符或提交待核实仍会拦截', t => {
  t.mock.timers.enable({apis:['Date'],now:new Date().setHours(12,0,0,0)});
  const {db,directory}=fixture(t);
  savePreferences(db,{platforms:['boss'],schedule:{accepted:['double_weekend'],preferred:null},
    companySize:{mode:'require',bands:['20-99']}});
  const version=saveResume(db,directory,resume);
  const candidates=['unknown','model','observed','pending','mismatch'].map(id=>({...listing,id,
    workSchedule:id==='mismatch'?'single_day':'unknown'}));
  const batch=saveSearchBatch(db,{...base,jobs:candidates});
  const submit=(id,extra={})=>reserveAction(db,{...base,kind:'apply',jobId:id,authorization:'selected',
    resumeId:version.id,onlineResumeVersion:'current',resumeMethod:'online',...extra});
  assert.deepEqual(batch.receipts[0].check.reviewCategories,['作息','公司条件']);
  assert.equal(batch.receipts[0].check.reviewAllowed,false);
  assert.throws(()=>submit('unknown'),/仍需核实/);
  savePreferences(db,{allowReviewCategories:['作息']});
  assert.throws(()=>submit('unknown'),/公司条件/);
  savePreferences(db,{allowReviewCategories:['作息','公司条件']});
  assert.equal(jobs(db).find(job=>job.id==='unknown').applicationCheck.allowed,true);
  assert.throws(()=>submit('mismatch'),/作息不符/);
  saveMatches(db,[{platform:'boss',id:'model',resumeId:version.id,role:'开发',level:'review',strengths:[],
    reason:'岗位职责待核实',advice:'待确认',reviewCategories:['岗位匹配']}]);
  assert.throws(()=>submit('model'),/岗位匹配/);
  const pending=submit('pending');
  assert.equal(pending.proceed,true);
  const secondBatch=saveSearchBatch(db,{...base,jobs:candidates});
  assert.equal(secondBatch.receipts.find(row=>row.id==='pending').check.status,'pending');
  const report=saveRoundReport(db,'search',{roundId:'allowed-review',observed:{boss:candidates.map(job=>job.id)},
    receipts:secondBatch.receipts,assessments:[{platform:'boss',id:'model',status:'review',reason:'岗位职责待核实',reviewCategories:['岗位匹配']},
      {platform:'boss',id:'observed',status:'review',reason:'学历条件待核实',reviewCategories:['学历']}]});
  assert.deepEqual(report.platforms[0].reviewAllowedIds,['unknown']);
  assert.equal(report.total.reviewAllowed,1);
  assert.throws(()=>submit('observed'),/学历/);
  t.mock.timers.tick(32_000);
  const allowed=submit('unknown');
  assert.equal(allowed.proceed,true);
  const body=JSON.parse(db.prepare('SELECT body FROM actions WHERE id=?').get(allowed.id).body);
  assert.deepEqual(body.acceptedReviewCategories,['作息','公司条件']);
  const duplicate=reserveAction(db,{...base,kind:'message',jobId:'pending',threadId:'pending-chat',operation:'greeting',
    authorization:'selected',text:'测试招呼'});
  assert.equal(duplicate.id,pending.id);
  assert.equal(duplicate.proceed,false);
  assert.equal(duplicate.blockedByOther,true);
  assert.equal(duplicate.actionUid,undefined);
  assert.throws(()=>savePreferences(db,{allowReviewCategories:['投递状态']}),/允许投递的待核实条件/);
});

test('命令行跨进程恢复增量搜岗、保存匹配和结算',t=>{
  const {db,directory}=fixture(t);
  saveActiveAccount(db,{...base,evidence:'测试'});
  savePreferences(db,{platforms:['boss'],roles:['开发'],locations:['东莞']});
  const cv=saveResume(db,directory,resume);
  const start=roundReport(directory,'search-start',{});
  const batch={...base,roundId:start.round.id,batchId:start.nextBatchId};
  const result=roundReport(directory,'search-batch',{...batch,jobs:[listing]});
  assert.deepEqual(result.detailIds,[listing.id]);
  assert.deepEqual(roundReport(directory,'search-status',{roundId:batch.roundId}).next.detailIds,[listing.id]);
  const report=roundReport(directory,'search-assess',{...batch,matches:[{id:listing.id,resumeId:cv.id,
    role:'开发',level:'high',strengths:['知识库'],reason:'有落地经验',advice:'优先'}]});
  assert.equal(report.total.final.matched,1);
  assert.ok(roundReport(directory,'search-finish',{roundId:batch.roundId}).finished);
  assert.equal(jobs(db)[0].match.level,'high');
});

test('找新机会先检查本账号已处理、历史待确认及当前列表条件，保留可继续找的岗位', t => {
  t.mock.timers.enable({apis:['Date'],now:new Date().setHours(12,0,0,0)});
  const { db, directory } = fixture(t);
  const cv = saveResume(db, directory, resume);
  savePreferences(db, { locations: ['东莞'], platforms: ['boss'], monthlyMinCny: 10000 });
  saveJobs(db, ['applied', 'contact', 'pending', 'failed', 'saved-only'].map(id => ({ ...listing, id })));
  saveJobs(db, [{ ...listing, id: 'stale-list', monthlyMinCny: 8000 }]);
  syncHistory(db, [
    { ...history, jobId: 'applied', threadId: 'applied' },
    { ...history, kind: 'contact', jobId: 'contact', threadId: 'contact', initiatedByUser: true },
    { ...history, kind: 'resume_sent', jobId: 'resume-sent', threadId: 'resume-sent' },
    { ...history, account: 'B', jobId: 'other-account', threadId: 'other-account' },
    { ...history, platform: '51job', jobId: 'other-platform', threadId: 'other-platform' },
  ]);
  saveMessages(db, [{ ...out, jobId: 'chat-only', threadId: 'chat-only' }, { ...out, jobId: 'contact', threadId: 'contact' }]);
  saveJobProgress(db, [{ ...saved, jobId: 'contact', threadId: 'contact' }]);
  saveChat(db, { ...thread, jobId: 'system-only', threadId: 'system-only',
    messages: [{ id: 'system', text: '系统提示', direction: 'system' }] });
  const submit = jobId => reserveAction(db, { ...base, kind: 'apply', authorization: 'selected', jobId,
    resumeId: cv.id, resumeMethod: 'online', onlineResumeVersion: 'current' });
  submit('pending');
  t.mock.timers.tick(32_000);
  finishAction(db, { ...submit('failed'), status: 'failed', evidence: '明确提交失败' });
  const start = { roundId: 'new-search', observed: { boss: [] }, receipts: [] };
  roundReport(directory, 'search-report', start);
  const listEntry = id => ({ id, company: listing.company, title: listing.title, location: '东莞', monthlyMinCny: 12000 });
  const entries = ['applied', 'applied', 'contact', 'resume-sent', 'chat-only', 'pending', 'failed', 'saved-only',
    'other-account', 'other-platform', 'same-company-new', 'low', 'stale-list', 'system-only'].map(listEntry);
  entries.find(job => job.id === 'low').monthlyMinCny = 8000;
  delete entries.find(job => job.id === 'stale-list').monthlyMinCny;
  const input = { ...base, roundId: start.roundId, jobs: entries };
  const first = roundReport(directory, 'search-batch', input);
  assert.deepEqual(first.detailIds, ['failed', 'saved-only', 'other-account', 'other-platform', 'same-company-new', 'stale-list', 'system-only']);
  assert.deepEqual(first.receipts.map(row => row.check.status), ['already', 'repeat', 'already', 'already', 'already',
    'pending', 'detail', 'detail', 'detail', 'detail', 'detail', 'excluded', 'detail', 'detail']);
  assert.equal(first.receipts.find(row => row.id === 'resume-sent').wasNew, true);
  assert.equal(first.receipts.find(row => row.id === 'stale-list').check.initial, 'review');
  assert.equal(listJobs(db, 'boss', {}, ['applied'])[0].description, listing.description);
  const firstReport = { ...start, revision: 2, observed: { boss: entries.map(job => job.id) }, receipts: first.receipts };
  const result = roundReport(directory, 'search-report', firstReport);
  assert.equal(result.total.found, 14);
  assert.equal(result.total.duplicates, 1);
  assert.deepEqual(result.total.final, { matched: 0, review: 2, excluded: 1, already: 4, unassessed: 6 });
  assert.equal(rows(db).find(row => row.jobId === 'contact').followupReady, true);

  const matched = { platform: 'boss', id: 'same-company-new', status: 'matched', reason: '符合职责' };
  saveJobs(db, [{ platform: 'boss', id: matched.id, description: '完整岗位描述' }]);
  t.mock.timers.tick(32_000);
  const sent = submit(matched.id);
  finishAction(db, { id: sent.id, actionUid:sent.actionUid, status: 'verified', evidence: '投递成功', eventAt: ago(0) });
  const second = roundReport(directory, 'search-batch', { ...input, jobs: ['same-company-new', 'applied', 'page-existing'].map(listEntry) });
  assert.deepEqual(second.detailIds, ['page-existing']);
  assert.deepEqual(second.receipts.map(row => row.check.status), ['repeat', 'repeat', 'detail']);
  syncHistory(db, [{ ...history, jobId: 'page-existing', threadId: 'page-existing' }]);
  const final = roundReport(directory, 'search-report', { ...firstReport, revision: 3,
    observed: { boss: [...firstReport.observed.boss, 'same-company-new', 'applied', 'page-existing'] },
    receipts: [...first.receipts, ...second.receipts], assessments: [matched,
      { platform: 'boss', id: 'page-existing', status: 'already', reason: '当前岗位页显示已投递' }] });
  assert.equal(final.total.final.already, 5);
  assert.equal(final.total.final.matched, 1);
  assert.equal(final.total.duplicates, 3);

  const later = { ...start, roundId: 'later-search' };
  roundReport(directory, 'search-report', later);
  const repeated = roundReport(directory, 'search-batch', { ...input, roundId: later.roundId, jobs: [listEntry(matched.id)] });
  assert.equal(repeated.receipts[0].check.status, 'already');
  assert.deepEqual(repeated.detailIds, []);
  roundReport(directory, 'search-report', { ...later, revision: 2, observed: { boss: [matched.id] }, receipts: repeated.receipts });
  const snapshot = readSnapshot(directory);
  assert.equal(snapshot.dailyReport.search.total.final.matched, 1);
  assert.equal(snapshot.workplaceJobs.find(job => job.id === matched.id).searchHistory[0].status, 'matched');
  assert.equal(snapshot.workplaceJobs.find(job => job.id === 'applied').searchHistory[0].status, 'already');
});

test('固定当前平台账号后，搜索、发送登记及默认来信跟进使用该账号', t => {
  const { db, directory } = fixture(t);
  saveJobs(db,[listing]);
  for (const account of ['A','previous']) {
    saveMessages(db,[{ ...thread, account, id: 'hr', direction: 'incoming', text: '您好' }]);
  }
  const active=roundReport(directory,'account-save',{platform:'boss',account:'A',label:'当前账号',
    checkedAt:ago(0),evidence:'个人中心显示当前账号'});
  assert.equal(active.account,'A');
  assert.deepEqual(readProfile(db).activeAccounts,[active]);
  assert.throws(()=>saveSearchBatch(db,{platform:'boss',account:'previous',jobs:[listing]}),/当前平台账号标识/);
  assert.throws(()=>reserveAction(db,{...thread,account:'previous',kind:'message',operation:'reply:hr',
    authorization:'selected',text:'回复'}),/当前平台账号标识/);
  assert.deepEqual(roundReport(directory,'inbox',{}).map(row=>row.account),['A']);
  const currentBatch=saveSearchBatch(db,{platform:'boss',account:'A',jobs:[listing]});
  assert.equal(currentBatch.receipts[0].check.status,'already');
});

test('批次检查识别唯一关联的会话发信，避免把同一 HR 的其他岗位误当成已处理', t => {
  const { db, directory } = fixture(t);
  const input = { ...base, jobs: ['first', 'second', 'unique'].map(id => ({ ...listing, id })) };
  saveJobs(db, input.jobs);
  syncHistory(db, [{ ...history, kind: 'contact', jobId: 'first', threadId: 'shared', initiatedByUser: true }]);
  saveMessages(db, [{ ...out, jobId: 'first', threadId: 'shared' }]);
  saveJobProgress(db, [
    { ...saved, jobId: 'first', threadId: 'shared', readWithoutReply: false },
    { ...saved, jobId: 'second', threadId: 'shared', readWithoutReply: false },
    { ...saved, jobId: 'unique', threadId: 'single', readWithoutReply: false },
  ]);
  const action = reserveAction(db, { ...base, threadId: 'single', kind: 'message', operation: 'greeting',
    authorization: 'selected', text: '您好，做过相关项目' });
  finishAction(db, { id: action.id, actionUid:action.actionUid, status: 'verified', evidence: '发送成功' });
  const result = roundReport(directory, 'search-batch', input);
  assert.deepEqual(result.receipts.map(row => row.check.status), ['already', 'detail', 'already']);
  assert.deepEqual(result.detailIds, ['second']);
});

test('本轮投递按平台和岗位汇总实际回执，重试、开聊和历史记录不重复计为新投递', t => {
  t.mock.timers.enable({apis:['Date'],now:new Date().setHours(12,0,0,0)});
  const { db, directory } = fixture(t);
  const cv = saveResume(db, directory, resume);
  const ids = ['a', 'chat', 'hello', 'pending', 'fail', 'old', 'skip', 'wait', 'wrong'];
  saveJobs(db, [...ids.map(id => ({ ...listing, id })), { ...listing, platform: '51job', id: 'a', url: null }]);
  const reserve = (platform, jobId) => reserveAction(db, {
    platform, jobId, account: 'test', kind: 'apply', authorization: 'selected', resumeId: cv.id,
    resumeMethod: 'online', onlineResumeVersion: 'current',
  });
  const submit = (platform, id, status) => {
    const event = reserve(platform, id);
    assert.equal(event.proceed, true);
    if (status !== 'pending') finishAction(db, { id: event.id, actionUid:event.actionUid, status, evidence: status === 'verified' ? '投递成功' : '平台拒绝提交' });
    return event.id;
  };
  const firstFailed = submit('boss', 'a', 'failed');
  t.mock.timers.tick(32_000);
  const direct = submit('boss', 'a', 'verified');
  t.mock.timers.tick(32_000);
  const { id: pending, actionUid } = reserve('boss', 'pending');
  t.mock.timers.tick(32_000);
  const failed = submit('boss', 'fail', 'failed');
  const otherPlatform = submit('51job', 'a', 'verified');
  const conversation = { platform: 'boss', account: 'test', jobId: 'chat', threadId: 'chat', evidence: '当前会话回执' };
  const chatting = syncHistory(db, [{ ...conversation, kind: 'contact', initiatedByUser: true },
    { ...conversation, kind: 'resume_sent' }]);
  assert.equal(chatting.receipts.length, 2);
  const alsoSent = syncHistory(db, [{ ...conversation, jobId: 'a', threadId: 'a', kind: 'resume_sent' }]).receipts[0].id;
  syncHistory(db, [{ platform: 'boss', account: 'test', jobId: 'old', evidence: '历史投递成功', eventAt: ago(3) }]);
  assert.equal(reserve('boss', 'old').proceed, false);

  const greeting = { platform: 'boss', account: 'test', kind: 'message', authorization: 'selected', jobId: 'hello',
    threadId: 'hello', text: '您好', operation: 'greet' };
  t.mock.timers.tick(32_000);
  const message = reserveAction(db, greeting);
  finishAction(db, { id: message.id, actionUid:message.actionUid, status: 'verified', evidence: '已开聊' });
  t.mock.timers.tick(32_000);
  const unsuccessfulSend = reserveAction(db, { ...greeting, operation: 'send-resume' });
  finishAction(db, { id: unsuccessfulSend.id, actionUid:unsuccessfulSend.actionUid, status: 'failed', evidence: '暂时无法发送简历' });
  const input = { targets: {
    boss: [
      { id: 'a', actionIds: [firstFailed, direct] }, { id: 'a', actionIds: [alsoSent] },
      { id: 'chat', actionIds: chatting.receipts.map(row => row.id) },
      { id: 'hello', actionIds: [message.id, unsuccessfulSend.id] }, { id: 'pending', actionIds: [pending] },
      { id: 'fail', actionIds: [failed] }, { id: 'old', status: 'already', reason: '岗位页确认以前已投' },
      { id: 'skip', status: 'skipped', reason: '岗位下架' }, { id: 'wait' }, { id: 'wrong', actionIds: [otherPlatform] },
    ], '51job': [{ id: 'a', actionIds: [otherPlatform] }], liepin: [],
  } };
  const report = roundReport(directory, 'apply-report', input);
  assert.deepEqual(report.total, { planned: 10, applied: 2, resumeSent: 1, contactOnly: 1, already: 1,
    pending: 2, failed: 1, skipped: 1, unprocessed: 1, sent: 3 });
  assert.deepEqual(report.platforms.map(row => [row.platform, row.planned, row.sent]).sort(),
    [['51job', 1, 1], ['boss', 9, 2], ['liepin', 0, 0]]);
  assert.equal(report.attention.find(row => row.id === 'wrong').status, 'pending');
  assert.equal(report.attention.find(row => row.id === 'hello').reason, '暂时无法发送简历');
  finishAction(db, { id: pending, actionUid, status: 'verified', evidence: '回执已核实' });
  const updated = roundReport(directory, 'apply-report', input);
  assert.equal(updated.total.sent, 4);
  assert.equal(updated.total.pending, 1);
});

test('今日汇总保存同一批次最新版本，跨批次去重并更新未确认的投递结果', t => {
  const { db, directory } = fixture(t);
  const cv = saveResume(db, directory, resume);
  saveJobs(db, [{ ...listing, id: 'b' }]);
  const initial = { roundId: 'search-one', revision: 1, observed: { boss: [], '51job': [] }, receipts: [] };
  const start = roundReport(directory, 'search-report', initial);
  const first = saveJobs(db, [{ ...listing, id: 'a' }, { ...listing, id: 'b' }]);
  const completed = roundReport(directory, 'search-report', { ...initial, revision: 2,
    observed: { boss: ['a', 'a', 'b', null], '51job': [] }, receipts: first.receipts,
    assessments: [{ platform: 'boss', id: 'a', status: 'matched', reason: '私有匹配依据' },
      { platform: 'boss', id: 'b', status: 'excluded', reason: '方向不符' }],
  });
  assert.equal(completed.round.day, start.round.day);
  assert.deepEqual(roundReport(directory, 'search-report', initial), completed);

  const second = saveJobs(db, [{ ...listing,id:'a' }, { ...listing,id:'c' }, { ...listing,platform:'51job',id:'a',url:null }]);
  saveRoundReport(db, 'search', { roundId: 'search-two', observed: { boss: ['a', 'c'], '51job': ['a','a'] },
    receipts: second.receipts, assessments: [
      { platform:'boss', id:'a', status:'review',reason:'要求待核实' }, { platform:'boss',id:'c',status:'matched',reason:'匹配' },
      { platform:'51job',id:'a',status:'matched',reason:'匹配' },
    ],
  });
  saveRoundReport(db, 'search', { roundId:'yesterday', observed:{boss:['past']}, receipts:[] });
  db.prepare("UPDATE round_reports SET local_day='2000-01-01' WHERE round_id='yesterday'").run();
  savePreferences(db, { locations:['北京'] });

  const snapshot = readSnapshot(directory);
  const search = snapshot.dailyReport;
  assert.equal(search.searchRounds, 2);
  assert.equal(search.day, completed.round.day);
  assert.deepEqual(search.search.total, { found:8, duplicates:3, missingId:1, unique:4, added:3, existing:1, unrecorded:0,
    initial:{eligible:4,review:0,excluded:0,already:0,unscreened:0}, final:{matched:2,review:1,excluded:1,already:0,unassessed:0}, newMatched:2, reviewAllowed:0,
    reviewCategories:[{label:'其他',count:1}] });
  assert.equal(search.search.platforms.find(row=>row.platform==='boss').unique, 3);
  assert.doesNotMatch(JSON.stringify(search), /私有匹配依据|方向不符/);
  const reviewed = snapshot.workplaceJobs.find(row => row.platform === 'boss' && row.id === 'a');
  assert.equal(reviewed.searchHistory.length, 1);
  assert.equal(reviewed.searchHistory[0].status, 'review');
  assert.equal(reviewed.searchHistory[0].reason, '要求待核实');
  assert.equal(reviewed.searchHistory[0].record, 'added');
  assert.equal(snapshot.workplaceJobs.find(row => row.id === 'b').searchHistory[0].reason, '方向不符');
  assert.equal(snapshot.activityJobs.find(row => row.id === 'past').searchHistory[0].date, '2000-01-01');

  savePreferences(db, { locations:[], allowReviewCategories:['其他'] });
  const reserve = (platform,jobId) => reserveAction(db, { platform,jobId,account:'test',kind:'apply',authorization:'selected',
    resumeId:cv.id,resumeMethod:'online',onlineResumeVersion:'current' });
  const plan = { roundId:'apply-one', revision:1, targets:{boss:[{id:'a'},{id:'c'}],liepin:[]} };
  roundReport(directory,'apply-report',plan);
  const pending = reserve('boss','a');
  roundReport(directory,'apply-report',{...plan,revision:2,targets:{boss:[{id:'a',actionIds:[pending.id]},
    {id:'c',status:'skipped',reason:'岗位下架'}],liepin:[]}});
  assert.equal(readSnapshot(directory).dailyReport.apply.total.pending,1);
  finishAction(db,{id:pending.id,actionUid:pending.actionUid,status:'verified',evidence:'核实已投'});
  assert.equal(readSnapshot(directory).dailyReport.apply.total.sent,1);

  const other = reserve('51job','a');
  finishAction(db,{id:other.id,actionUid:other.actionUid,status:'verified',evidence:'投递成功'});
  saveRoundReport(db,'apply',{roundId:'apply-two',targets:{boss:[{id:'a',status:'already'}],
    '51job':[{id:'a',actionIds:[other.id]}]}});
  const daily = readSnapshot(directory).dailyReport;
  assert.equal(daily.applyRounds,2);
  assert.deepEqual(daily.apply.total,{planned:3,applied:2,resumeSent:0,contactOnly:0,already:0,pending:0,failed:0,skipped:1,unprocessed:0,sent:2,outsidePlan:0,planRecorded:true});
  assert.equal(daily.apply.platforms.find(row=>row.platform==='liepin').planned,0);
  assert.equal(dailyRoundReport(db,'2000-01-01').search.total.found,1);
  const activity = readSnapshot(directory).workplaceJobs;
  assert.equal(activity.find(row=>row.platform==='boss'&&row.id==='a').applicationHistory[0].status,'applied');
  assert.equal(activity.find(row=>row.platform==='boss'&&row.id==='c').applicationHistory[0].reason,'岗位下架');
});

test('今日统计同时计入真实发生于今天的历史动作，批次内外合并同岗位和会话', t => {
  t.mock.timers.enable({apis:['Date'],now:new Date().setHours(12,0,0,0)});
  const { db, directory } = fixture(t);
  const eventAt = new Date().toISOString();
  const evidence = { account: 'A', eventAt, evidence: '平台已确认' };
  const saved = syncHistory(db, [
    { ...evidence, platform: '51job', kind: 'apply', jobId: 'formal' },
    { ...evidence, platform: 'boss', kind: 'resume_sent', jobId: 'both', threadId: 'both' },
    { ...evidence, platform: 'boss', kind: 'contact', jobId: 'both', threadId: 'both', initiatedByUser: true },
    { ...evidence, platform: 'boss', kind: 'contact', jobId: 'only', threadId: 'only', initiatedByUser: true },
    { ...evidence, platform: 'liepin', kind: 'resume_sent', threadId: 'unlinked' },
    { ...evidence, platform: 'liepin', kind: 'contact', threadId: 'unlinked', initiatedByUser: true },
    { ...evidence, platform: 'boss', kind: 'contact', jobId: 'linked', threadId: 'linked', initiatedByUser: true },
    { ...evidence, platform: 'boss', kind: 'resume_sent', threadId: 'linked' },
    { ...evidence, platform: 'liepin', kind: 'apply', jobId: 'past', eventAt: ago(2) },
    { platform: 'liepin', account: 'A', kind: 'apply', jobId: 'unknown-date', evidence: '没有发生日期的历史记录' },
  ]);
  const cv = saveResume(db, directory, resume);
  saveJobs(db, ['pending','failed'].map(id => ({ ...listing, platform:'liepin', id, url:null })));
  const submit = jobId => reserveAction(db, { platform:'liepin', account:'A', kind:'apply', authorization:'selected',
    jobId, resumeId:cv.id, resumeMethod:'online', onlineResumeVersion:'current' });
  submit('pending');
  t.mock.timers.tick(32_000);
  finishAction(db,{...submit('failed'),status:'failed',evidence:'提交失败'});

  const reply = reserveAction(db,{platform:'boss',account:'A',kind:'message',authorization:'selected',jobId:'reply-only',
    threadId:'reply-only',operation:'reply:1',text:'已回复'});
  finishAction(db,{id:reply.id,actionUid:reply.actionUid,status:'verified',eventAt,evidence:'已发消息'});
  const existing = readSnapshot(directory).dailyReport;
  assert.equal(existing.applyRounds, 0);
  assert.deepEqual(existing.apply.total,{planned:0,applied:1,resumeSent:3,contactOnly:1,already:0,pending:1,failed:1,
    skipped:0,unprocessed:0,sent:4,outsidePlan:7,planRecorded:false});
  assert.equal(existing.apply.platforms.find(row=>row.platform==='liepin').sent,1);
  assert.equal(existing.apply.platforms.find(row=>row.platform==='boss').contactOnly,1);

  const receipt = saved.receipts.find(row=>row.kind==='resume_sent' && row.target==='both');
  saveRoundReport(db,'apply',{roundId:'recorded',targets:{boss:[{id:'both',actionIds:[receipt.id]},
    {id:'planned-only',status:'skipped',reason:'本轮跳过'}]}});
  const merged = readSnapshot(directory).dailyReport;
  assert.deepEqual(merged.apply.total,{planned:2,applied:1,resumeSent:3,contactOnly:1,already:0,pending:1,failed:1,
    skipped:1,unprocessed:0,sent:4,outsidePlan:6,planRecorded:true});
  assert.equal(merged.apply.platforms.find(row=>row.platform==='boss').planRecorded,true);
  assert.equal(merged.apply.platforms.find(row=>row.platform==='51job').planRecorded,false);
});

test('网页读取器只接受可见且唯一的原会话，不能越过证据不足的新消息', () => {
  const node = attrs => ({ getClientRects:()=>[{}], getAttribute:name=>attrs[name] ?? null,
    matches:()=>attrs['data-direction']==='system' });
  const selected = node({'data-thread-id':'t'});
  const messages = [node({'data-mid':'q','data-direction':'incoming'}),node({'data-direction':'system'})];
  const pane = { ...node({}), closest:()=>selected, querySelectorAll:()=>messages };
  const tabs = [selected];
  const document = { querySelectorAll:selector=>selector.includes('.selected') ? tabs : [pane] };
  const read = () => runInNewContext('('+readThreadMessage.toString()+')(spec)',{
    spec:{domain:'51job.com'},location:{hostname:'i.51job.com'},document,
  });
  assert.deepEqual({...read()},{threadId:'t',id:'q',direction:'incoming'});
  messages.push(node({'data-message-id':'new'}));
  assert.equal(read(),null);
  messages.pop();
  tabs.push(node({'data-thread-id':'other'}));
  assert.equal(read(),null);
  tabs.pop();
  pane.closest=()=>node({'data-thread-id':'other'});
  assert.equal(read(),null);
});

test('BOSS 人数区间支持不同连接符，跨界时即使允许公司条件也不能首次开聊', t => {
  const {db,cv}=automationFixture(t);
  savePreferences(db,{companySize:{mode:'require',minEmployees:100,maxEmployees:9999},allowReviewCategories:['公司条件']});
  const url=listing.url;
  for (const size of ['50-150人','50 ～ 150 人','50–150人','50 至 150人','50人至150人']) {
    const fields={'.sider-company':'制造业\n'+size, '.job-detail .job-sec-text':'知识库开发'};
    const document={title:'职位详情',body:{innerText:'招聘中'},
      querySelector:selector=>fields[selector]?{innerText:fields[selector]}:null};
    const detail=runInNewContext('('+readDetail.toString()+')(url)',{URL,url,document,location:new URL(url)});
    const patch=detailPatch(listing,detail);
    assert.deepEqual(patch.companySize,{minEmployees:50,maxEmployees:150});
    saveJobs(db,[{...listing,...patch}]);
  }
  saveMatches(db,[{...listing,resumeId:cv.id,role:'开发',level:'high',reason:'有知识库项目经历',strengths:['知识库'],advice:'核实人数'}]);
  const action={...base,kind:'contact',jobId:listing.id,resumeId:cv.id,authorization:'selected',
    control:'立即沟通',historyEmpty:true,usePlatformGreeting:true};
  assert.throws(()=>reserveAction(db,action),/仍需核实.*公司人数/);
  assert.equal(reserveAction(db,{...action,override:{companySize:{mode:'require',minEmployees:50}}}).proceed,true);
  assert.equal(jobs(db)[0].screen.reviewAllowed,false);
});

test('BOSS 详情使用实际沟通入口，通用职位标签不遮盖入口和关闭状态', () => {
  const url = 'https://www.zhipin.com/job_detail/example.html';
  const read = (status, operation) => {
    const values = { '.job-status': status, '.job-op': operation, '.job-detail .job-sec-text': '岗位描述' };
    const document = { title: '岗位详情', body: { innerText: '岗位详情' },
      querySelector(selector) { return values[selector] ? { innerText: values[selector] } : null; } };
    return runInNewContext('(' + readDetail.toString() + ')(url)', { URL, url, document, location: new URL(url) });
  };
  assert.equal(read('最新', '感兴趣 立即沟通\n完善在线简历').evidence, '立即沟通');
  assert.equal(read('招聘中', '继续沟通').evidence, '继续沟通');
  const closed = read('岗位已下架', '立即沟通');
  assert.equal(closed.status, 'closed');
  assert.equal(closed.evidence, '岗位已下架');
});

test('安全中心跳转被识别为人工验证，原岗位确认后补全待核实公司', () => {
  const url='https://www.liepin.com/job/0000000000.shtml';
  const location=new URL('https://safe.liepin.com/page/liepin/captchaPage_PC');
  const document={title:'安全中心-验证码',body:{innerText:'账号行为异常'},querySelector(){return null;}};
  const state=runInNewContext('('+readDetail.toString()+')(url)',{URL,url,location,document});
  assert.equal(state.status,'verification');
  const row={...listing,company:'待核实公司'};
  const patch=detailPatch(row,{status:'found',detail:{...listing,company:'已核实招聘公司'}});
  assert.equal(patch.company,'已核实招聘公司');
  assert.equal(detailPatch({...listing,company:'此前已核实公司'},{status:'found',detail:{...listing,company:'另一公司'}}),null);
});

test('补录遇验证停止，已核实岗位保留，后续计划跳过已补记录', async t => {
  const { db, directory } = fixture(t);
  syncHistory(db,['a','b','c'].map(id=>({...history,jobId:id,threadId:id,company:listing.company,
    title:listing.title,jobUrl:'https://www.zhipin.com/job_detail/'+id+'.html'})));
  let n=0;
  const result=await supplement(null,{...base,directory},async (_,row) => ++n===1 ?
    { status:'found',patch:{...listing,id:row.id,url:row.url,workplaceCoordinates:[{lat:23,lng:114,crs:'gcj02'}]} }:
    { status:'verification' });
  assert.equal(n,2);
  assert.equal(result.status,'blocked');
  assert.equal(jobs(db).length,1);
  assert.equal(repairPlan(db,'boss','A',{}).missingDetail,2);
  assert.equal(insights(db).summary.newEligible,0);
  assert.equal(rows(db).length,3);
  assert.equal(detailPatch(listing,{status:'found',detail:{...listing,company:'另一家公司'}}),null);
  assert.equal(monthlyFloor('1.2-1.6万·13薪'),12000);
  assert.equal(monthlyFloor('12-18K'),12000);
  assert.equal(monthlyFloor('30-50万/年'),null);
});

test('跨电脑恢复兼容 Windows 和 macOS 附件路径，不导入登录启动项', async t => {
  const { db, directory } = fixture(t);
  const original = join(directory, 'sample.pdf');
  writeFileSync(original, 'sample');
  const cv = saveResume(db, directory, { ...resume, file: original });
  const name = basename(cv.file);
  saveSetting(db, 'loginLauncher', true);
  for (const prefix of ['C:\\Users\\用户 A\\JobTrail\\resumes\\', '/Users/用户 A/.jobtrail/resumes/']) {
    const body = JSON.parse(db.prepare('SELECT body FROM resumes WHERE id=?').get(cv.id).body);
    db.prepare('UPDATE resumes SET body=? WHERE id=?').run(JSON.stringify({ ...body, file: prefix + name }), cv.id);
    const backup = await backupStore(directory);
    const target = join(directory, '迁移 ' + backup.id.slice(-8));
    const copied = join(target, 'backups', backup.id);
    mkdirSync(join(copied, 'resumes'), { recursive: true });
    for (const path of ['jobs.sqlite', 'manifest.json', join('resumes', name)]) {
      copyFileSync(join(backup.path, path), join(copied, path));
    }
    await restoreStore(target, { id: backup.id, confirm: true });
    const restored = openStore(DatabaseSync, target);
    try {
      const file = readProfile(restored).resumes[0].file;
      assert.equal(file, join(target, 'resumes', name));
      assert.equal(readFileSync(file, 'utf8'), 'sample');
      assert.equal(setting(restored, 'loginLauncher', false), false);
    } finally { restored.close(); }
  }
});

test('备份带附件，恢复前保留回退点，拒绝损坏备份和未确认恢复', async t => {
  const { db, directory } = fixture(t);
  const file=join(directory,'resume.txt');
  writeFileSync(file,'test');
  saveResume(db,directory,{...resume,file});
  saveJobs(db,[listing]);
  saveSetting(db,'dashboardHome',{lat:23,lng:114});
  saveRoundReport(db,'search',{roundId:'backup-search',observed:{boss:[]},receipts:[]});
  const backup=await backupStore(directory);
  assert.equal(backup.attachments,1);
  await assert.rejects(restoreStore(directory,{id:backup.id}),/确认/);
  saveCompany(db,{name:'甲公司',mode:'blocked'});
  saveRoundReport(db,'search',{roundId:'later-search',observed:{boss:[]},receipts:[]});
  const result=await restoreStore(directory,{id:backup.id,confirm:true});
  assert.ok(result.previousBackup);
  assert.equal(listBackups(directory).length,2);
  assert.equal(readProfile(db).preferences.companies.length,0);
  assert.equal(readFileSync(readProfile(db).resumes[0].file,'utf8'),'test');
  assert.equal(readSnapshot(directory).dailyReport.searchRounds,1);
  writeFileSync(join(backup.path,'jobs.sqlite'),'bad');
  await assert.rejects(restoreStore(directory,{id:backup.id,confirm:true}),/校验/);
  assert.equal(jobs(db).length,1);
});

test('旧数据库和旧备份没有批次统计表时仍可查看和恢复今日页面', async t => {
  const { db, directory } = fixture(t);
  db.exec('DROP TABLE round_reports');
  assert.equal(readSnapshot(directory).dailyReport.searchRounds,0);
  const legacy = await backupStore(directory);
  roundReport(directory,'search-report',{roundId:'after-migration',observed:{boss:[]},receipts:[]});
  assert.equal(readSnapshot(directory).dailyReport.searchRounds,1);
  await restoreStore(directory,{id:legacy.id,confirm:true});
  assert.equal(readSnapshot(directory).dailyReport.searchRounds,0);
});

test('看板同源操作可保存公司和会话偏好，拒绝跨域请求', async t => {
  const { db, directory } = fixture(t);
  saveJobs(db,[listing]);
  syncHistory(db,[history]);
  const server=createDashboardServer(directory);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const snapshot=await (await fetch(origin+'/api/dashboard')).json();
  const row=snapshot.records[0];
  const change=(data,source=origin)=>fetch(origin+'/api/record',{method:'POST',
    headers:{'Content-Type':'application/json',Origin:source},body:JSON.stringify({key:row.key,company:row.company,...data})});
  assert.equal((await change({action:'stop',stopped:true},'http://example.invalid')).status,403);
  assert.equal((await change({action:'stop',stopped:true})).status,200);
  assert.equal(rows(db)[0].stopped,true);
  assert.equal((await change({action:'company',mode:'avoid'})).status,200);
  assert.equal(jobs(db)[0].screen.companyMode,'avoid');
  assert.equal((await change({action:'company',mode:'remove'})).status,200);
  assert.equal(jobs(db)[0].screen.companyMode,null);
});

test('面试记录支持从投递明细更新与独立补录，结束后跨平台去重并允许更正', async t => {
  const { db, directory } = fixture(t);
  saveJobs(db,[listing,{ ...listing, platform:'liepin', id:'second', company:'甲 公 司' },
    { ...listing, id:'third', company:'线下公司' }]);
  syncHistory(db,[history]);
  saveJobProgress(db,[{ ...saved, stage:'interview' }]);
  const server = createDashboardServer(directory);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const save = (input, source = origin) => fetch(origin + '/api/interview', {
    method: 'POST', headers: { 'Content-Type':'application/json', Origin:source }, body: JSON.stringify(input),
  });
  const { interviews: [invite] } = readSnapshot(directory);
  assert.equal(invite.status,'interview');
  assert.equal(readSnapshot(directory).interviewLabels[invite.status],'邀约待确认');
  assert.equal((await save({ company:'线下公司', status:'declined' }, 'https://example.org')).status,403);
  const opened = await (await save({ recordKey:invite.recordKey, status:'interviewing' })).json();
  const [manual] = opened.interviews;
  assert.equal(opened.records[0].interview.status,'interviewing');
  assert.equal(jobs(db).find(job => job.id === 'second').screen.status,'eligible');
  const outcome = { id:manual.id, version:manual.version, recordKey:invite.recordKey, status:'interview_failed',
    date:'2026-12-17', note:'面试结果已确认' };
  const closed = await (await save(outcome)).json();
  assert.equal(closed.records[0].interview.status,'interview_failed');
  assert.equal(closed.interviews[0].note,outcome.note);
  assert.deepEqual(closed.interviews[0].history.map(item => item.status),['interviewing','interview_failed']);
  assert.equal(jobs(db).find(job => job.id === 'second').screen.interviewExcluded,true);
  assert.equal(closed.workplaceJobs.find(job => job.id === 'second').interviewId,manual.id);
  assert.throws(() => reserveAction(db,{ ...thread, jobId:'second', platform:'liepin', kind:'apply', authorization:'selected' }),/按已登记的面试进展/);
  assert.equal((await save({ ...outcome, status:'passed' })).status,409);
  saveJobProgress(db,[{ ...saved, stage:'talking', checkedAt:ago(1) }]);
  assert.equal(rows(db)[0].stage,'talking');
  assert.equal(rows(db)[0].interview.status,'interview_failed');
  assert.equal((await save({ ...outcome, version:closed.interviews[0].version, status:'passed' })).status,200);
  assert.equal(jobs(db).find(job => job.id === 'second').screen.status,'eligible');
  const standalone = await (await save({ company:'线下公司', status:'declined' })).json();
  assert.equal(standalone.interviews.find(row => row.company === '线下公司').linked,false);
  assert.equal(jobs(db).find(job => job.id === 'third').screen.interviewExcluded,true);
  assert.equal(listHistory(db,null,null,[]).length,1);
});

async function dashboardPost(t, directory) {
  const server = createDashboardServer(directory);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  return async (path, data, expected=200) => {
    const response = await fetch(origin + '/api/' + path, {
      method:'POST', headers:{ 'Content-Type':'application/json', Origin:origin }, body:JSON.stringify(data),
    });
    const snapshot = await response.json();
    assert.equal(response.status, expected, snapshot.error);
    return snapshot;
  };
}

test('跨平台投递按面试去重，拒绝异岗、异地和重复关联，分别保留原平台投递', async t => {
  const {db,directory} = fixture(t);
  const post = await dashboardPost(t,directory);
  const jobs = [listing, {...listing,platform:'51job',company:'甲 公 司'}, {...listing,platform:'liepin'},
    {...listing,id:'other',title:'测试'}, {...listing,id:'city',location:'广州'}, {...listing,id:'company',company:'乙公司'}];
  saveJobs(db,jobs);
  syncHistory(db,jobs.map(job=>({...history,platform:job.platform,jobId:job.id,threadId:'thread-'+job.id})));
  const initial = readSnapshot(directory);
  const [boss,other,extra,different,city,company] = jobs.map(job =>
    initial.workplaceJobs.find(r=>r.platform===job.platform && r.id===job.id).recordKey);
  const first = {date:'2026-12-01',time:'16:00',mode:'现场面试',place:'A 栋',note:'项目演示'};
  const body = {recordKeys:[boss,other],status:'scheduled',rounds:[first]};
  for (const key of [different,city,company,boss]) {
    await post('interview',{...body,recordKeys:[boss,key]},400);
  }
  assert.equal(readSnapshot(directory).interviews.length,0);
  const linked = await post('interview',body);
  assert.equal(linked.summary.interviews,1);
  assert.equal(linked.interviews.length,1);
  const [item] = linked.interviews;
  assert.equal(item.group,'upcoming');
  assert.deepEqual(new Set(item.recordKeys),new Set([boss,other]));
  assert.equal(linked.records.filter(r=>r.interview?.id===item.id).length,2);
  assert.equal(linked.records.filter(r=>r.interview && r.followupReady).length,0);
  assert.deepEqual(linked.effectiveness.funnel,{sent:5,replies:1,interviews:1,offers:0,onboarded:0});
  const summary=linked.effectiveness.companies;
  assert.deepEqual(summary.total,{sent:2,interviews:1,interviewed:0,upcoming:1,unknownSent:0});
  assert.equal(summary.platforms.find(row=>row.platform==='boss').interviews,1);
  assert.equal(summary.platforms.find(row=>row.platform==='51job').interviews,1);
  assert.equal(summary.platforms.find(row=>row.platform==='liepin').interviews,0);
  assert.ok(!Object.hasOwn(item,'targets') && !Object.hasOwn(item,'target'));
  await post('interview',{status:'offer',recordKeys:[other]},409);
  const attach = {id:item.id,version:item.version,status:'awaiting_result',recordKeys:[extra]};
  const waiting = await post('interview',attach);
  assert.equal(waiting.interviews[0].group,'waiting');
  assert.deepEqual(new Set(waiting.interviews[0].recordKeys),new Set([boss,other,extra]));
  assert.deepEqual(waiting.interviews[0].rounds,[first]);
  await post('interview',attach,409);
  let updated = waiting;
  for (const status of ['offer','accepted','onboarded']) {
    updated = await post('interview',{id:item.id,version:updated.interviews[0].version,status});
    assert.equal(updated.interviews[0].group,status==='onboarded'?'done':'offer');
  }
  assert.equal(updated.records.length,6);
  assert.equal(listHistory(db,null,null,[]).length,6);
  assert.deepEqual(updated.effectiveness.funnel,{sent:4,replies:1,interviews:1,offers:1,onboarded:1});
  assert.deepEqual(updated.effectiveness.companies.total,{sent:2,interviews:1,interviewed:1,upcoming:0,unknownSent:0});
});

test('复盘计入手动面试并区分邀约和已面试，未知平台单列', t => {
  const {db,directory}=fixture(t);
  saveInterview(db,{company:'手动公司',title:'研发',status:'awaiting_result'});
  saveInterview(db,{company:'另一公司',title:'应用',status:'scheduled',date:'2026-12-30'});
  saveInterview(db,{company:'待补公司',title:'应用',status:'needs_review'});
  const stats=readSnapshot(directory).effectiveness.companies;
  assert.deepEqual(stats.total,{sent:0,interviews:2,interviewed:1,upcoming:1,unknownSent:0});
  assert.deepEqual(stats.platforms.find(row=>row.platform===null),{
    platform:null,name:'未关联平台',sent:0,interviews:2,interviewed:1,upcoming:1,unknownSent:0,
  });
});

test('BOSS 面试场次同步按账号岗位和时间合并，保留手动结果及聊天依据', t=>{
  const {db,directory}=fixture(t);
  saveJobs(db,[listing,{...listing,id:'existing'}]);
  syncHistory(db,[{...history,jobId:'existing',threadId:'existing-chat'}]);
  saveInterview(db,{status:'interview_failed',date:'2026-12-10',note:'手动结果'},rows(db)[0]);
  const item=(jobId,date,time,status='arranged')=>({jobId,jobUrl:`https://www.zhipin.com/job_detail/${jobId}.html`,company:'甲公司',title:'开发',date,time,status,place:'会面地址',mode:'视频面试',evidence:'面试列表凭据'});
  const input={account:'A',checkedAt:'2026-12-22T12:00:00+08:00',sourceUrl:'https://www.zhipin.com/web/geek/recommend?tab=3&page=1',rows:[
    item('new','2026-12-23','10:00','cancelled'),item('new','2026-12-23','14:00'),
    item('existing','2026-12-09','15:00'),item('past','2026-12-18','10:00'),item('expired','2026-12-18','11:00','expired'),
  ]};
  saveMessages(db,[{...thread,jobId:'existing',threadId:'existing-chat',id:'chat-confirm',direction:'incoming',text:'面试已结束，感谢参与',sentAt:'2026-12-09T16:00:00+08:00'}]);
  input.chatAssessments=[{jobId:'existing',date:'2026-12-09',time:'15:00',threadId:'existing-chat',messageIds:['chat-confirm'],status:'awaiting_result',reason:'HR 确认面试结束'}];
  const result=syncBossInterviews(db,input);
  assert.equal(result.added,3);
  assert.equal(result.updated,1);
  assert.equal(result.conflicts.length,1);
  const snapshot=readSnapshot(directory);
  const byJob=id=>snapshot.interviews.find(row=>row.platformAppointments?.some(a=>a.jobId===id));
  assert.equal(byJob('new').status,'scheduled');
  assert.equal(byJob('new').time,'14:00');
  assert.equal(byJob('new').platformAppointments.length,2);
  assert.equal(byJob('existing').status,'interview_failed');
  assert.equal(byJob('existing').date,'2026-12-10');
  assert.equal(byJob('existing').chatAssessment.status,'awaiting_result');
  assert.equal(byJob('past').status,'needs_review');
  assert.equal(byJob('expired').status,'expired');
  assert.equal(listHistory(db,null,null,[]).length,1);
  syncBossInterviews(db,input);
  assert.equal(readSnapshot(directory).interviews.length,4);
  const next={...input,checkedAt:'2026-12-24T12:00:00+08:00',rows:[item('new','2026-12-23','14:00','cancelled')],chatAssessments:[]};
  syncBossInterviews(db,next);
  const cancelled=readSnapshot(directory).interviews.find(row=>row.platformAppointments?.some(a=>a.jobId==='new'));
  assert.equal(cancelled.status,'cancelled');
  assert.equal(cancelled.platformAppointments.length,2);
});

test('旧版单一投递关联能补充来源，面试来信只标记当前平台的最近一条', async t => {
  const {db,directory} = fixture(t);
  const post = await dashboardPost(t,directory);
  saveJobs(db,[listing,{...listing,platform:'51job'}]);
  syncHistory(db,[history,{...history,platform:'51job'}]);
  saveSetting(db,'interviews',[{id:'old',version:1,company:listing.company,title:listing.title,
    status:'scheduled',target:interviewTarget(thread),updatedAt:ago(4),note:'原始备注'}]);
  const incoming = {...thread,id:'hr',direction:'incoming',sentAt:ago(3),text:'测试来信正文'};
  saveMessages(db,[incoming,{...incoming,platform:'51job'}]);
  const initial = readSnapshot(directory);
  assert.equal(initial.interviews[0].recordKeys.length,1);
  const added = await post('interview',{id:'old',version:1,recordKeys:[initial.records.find(r=>r.platform==='51job').key],status:'scheduled'});
  assert.equal(added.interviews[0].recordKeys.length,2);
  assert.equal(added.interviews[0].note,'原始备注');
  assert.ok(!JSON.stringify(added).includes(incoming.text));
  const boss = added.records.find(r=>r.platform==='boss');
  const mark = {action:'handled',key:boss.key,messageKey:boss.messageKey};
  saveMessages(db,[{...incoming,id:'new',sentAt:ago(2)}]);
  await post('record',mark,409);
  const latest = readSnapshot(directory).records.find(r=>r.platform==='boss');
  const result = await post('record',{...mark,messageKey:latest.messageKey});
  assert.equal(result.records.find(r=>r.platform==='boss').needsReply,false);
  assert.equal(result.records.find(r=>r.platform==='51job').needsReply,true);
  assert.equal(result.interviews[0].group,'upcoming');
  assert.equal(listHistory(db,null,null,[]).length,2);
});

test('同一岗位从入库到入职，Skill 和看板全程保持唯一进度',async t=>{
  const {directory,cv}=automationFixture(t);
  const post=await dashboardPost(t,directory);
  const cli=(name,input={})=>roundReport(directory,name,input);
  const check=(group,phase,snapshot=readSnapshot(directory))=>{
    assert.equal(snapshot.workplaceJobs.length,1);
    const [job]=snapshot.workplaceJobs;
    assert.deepEqual([job.lifecycle.group,job.lifecycle.phase],[group,phase]);
    if(snapshot.records.length){
      assert.equal(snapshot.records.length,1);
      assert.equal(snapshot.records[0].lifecycle.phase,phase);
    }
    return snapshot;
  };
  assert.equal(cli('opportunities').total,0);
  cli('search-batch',{...base,jobs:[listing]});
  check('jobs','assess');
  cli('match-save',[{platform:'boss',id:listing.id,resumeId:cv.id,level:'high',role:'开发',
    strengths:['知识库'],reason:'有落地经验',advice:'优先'}]);
  check('jobs','ready');
  assert.equal(cli('opportunities').counts.ready,1);
  const submit={...thread,kind:'apply',authorization:'selected',resumeId:cv.id,onlineResumeVersion:'v1'};
  const action=cli('reserve',submit);
  assert.ok(action.proceed);
  check('records','pending');
  assert.equal(cli('opportunities').total,0);
  cli('finish',{id:action.id,actionUid:action.actionUid,status:'verified',threadId:thread.threadId,eventAt:ago(1),evidence:'投递成功'});
  check('records','sent');
  assert.equal(cli('reserve',submit).proceed,false);
  cli('messages-save',[{...out,id:'question',direction:'incoming',text:'方便介绍一下项目吗？',sentAt:ago(0)}]);
  const reply=check('records','reply').records[0];
  assert.equal(reply.needsReply,true);
  cli('progress-save',[{...saved,stage:'talking',readWithoutReply:false,checkedAt:ago(0),evidence:'讨论项目'}]);
  cli('messages-save',[{...out,sentAt:ago(0)}]);
  check('records','talking');
  const first={date:ago(0).slice(0,10),time:'14:00',mode:'视频面试'};
  let state=await post('interview',{recordKeys:[reply.key],status:'scheduled',rounds:[first]});
  check('interviews','scheduled',state);
  for(const status of ['awaiting_result','offer','accepted','onboarded']){
    const {id,version}=state.interviews[0];
    state=await post('interview',{id,version,status});
    check(status==='onboarded'?'ended':'interviews',status,state);
  }
  assert.equal(cli('opportunities').total,0);
  assert.deepEqual(state.effectiveness.funnel,{sent:1,replies:1,interviews:1,offers:1,onboarded:1});
});

test('换账号后机会池、试算和看板不沿用旧投递，历史复盘仍保留原回执', t => {
  const {db,directory}=fixture(t);
  savePreferences(db,{platforms:['boss'],roles:['开发'],locations:['东莞']});
  saveActiveAccount(db,{...base,evidence:'测试 A'});
  const cv=saveResume(db,directory,resume);
  const batch=saveSearchBatch(db,{...base,jobs:[listing]});
  saveMatches(db,[{...base,id:listing.id,resumeId:cv.id,level:'high',role:'开发',strengths:['项目'],reason:'匹配',advice:'推荐'}]);
  const query=()=>roundReport(directory,'opportunities',{},undefined,['--platform','boss','--platform','liepin']);
  assert.equal(query().counts.ready,1);
  const event=syncHistory(db,[{...history,eventAt:ago(0)}]).receipts[0];
  saveRoundReport(db,'apply',{roundId:'active-apply',targets:{boss:[{id:listing.id,actionIds:[event.id]}]}});
  saveRoundReport(db,'search',{roundId:'active-search',observed:{boss:[listing.id]},receipts:batch.receipts,
    assessments:[{platform:'boss',id:listing.id,status:'already',reason:'已投'}]});
  assert.equal(query().total,0);
  saveActiveAccount(db,{...base,account:'B',evidence:'测试 B'});
  assert.equal(query().counts.ready,1);
  const switched={...base,account:'B',jobs:[listing],roundId:'active-search'};
  assert.throws(()=>saveSearchBatch(db,switched),/另起一轮/);
  assert.throws(()=>saveRoundReport(db,'search',{roundId:'mixed',observed:{boss:[listing.id]},receipts:batch.receipts}),/账号已变化/);
  db.prepare("UPDATE round_reports SET body=json_remove(body,'$.boss[0].account') WHERE kind='apply'").run();
  assert.equal(query().counts.ready,1);
  const state=readSnapshot(directory);
  assert.equal(state.workplaceJobs[0].lifecycle.phase,'ready');
  assert.equal(state.workplaceJobs[0].tracked,false);
  assert.equal(state.dailyReport.apply.total.sent,1);
  assert.equal(roundReport(directory,'prefs-preview',{}).before.untracked,1);
  assert.equal(listHistory(db,'boss',base.account,[]).length,1);
  saveActiveAccount(db,{...base,evidence:'切回 A'});
  assert.equal(query().total,0);
});

test('精简档案只返回当前简历标识、偏好和本轮摘要', t=>{
  const {db,directory}=fixture(t);
  const cv=saveResume(db,directory,resume);
  savePreferences(db,{locations:['东莞']});
  saveActiveAccount(db,{...base,evidence:'测试'});
  saveGrant(db,{...base,kind:'reply',enabled:true});
  const brief=roundReport(directory,'profile',{locations:['深圳']},undefined,['--brief']);
  assert.deepEqual(brief.resumes,[{id:cv.id,label:cv.label}]);
  assert.deepEqual(brief.preferences.locations,['东莞']);
  assert.match(brief.search.summary,/深圳/);
  for (const key of ['activeAccounts','applyGrants','replyGrants','followupGrants']) assert.ok(!(key in brief));
  assert.equal(readProfile(db).resumes[0].content,resume.content);
});

test('城市与区县名可共存，开放式薪酬和区间薪酬均按明确起薪筛选',t=>{
  const {db}=fixture(t);
  savePreferences(db,{locations:['深圳'],monthlyMinCny:10000});
  const entries=['深圳','深圳市','深圳·南山区','深圳市-福田区','深圳市南山区','广州','深圳/广州','深圳-广州']
    .map((location,i)=>({...listing,id:'c'+i,location}));
  entries.push(...['8K起','8K以上','8K','8-9K','8-10K'].map((salaryLabel,i)=>({...listing,location:'深圳',id:'s'+i,monthlyMinCny:null,salaryLabel})));
  const batch=saveSearchBatch(db,{...base,jobs:entries});
  assert.deepEqual(batch.receipts.map(row=>row.check.initial),[
    'eligible','eligible','eligible','eligible','eligible','excluded','review','review',
    'excluded','excluded','excluded','excluded','excluded']);
  assert.equal(jobs(db).find(j=>j.id==='c2').location,'深圳·南山区');
  assert.equal(jobs(db,{locations:['深圳市']}).find(j=>j.id==='c0').screen.status,'eligible');
  saveJobs(db,[{...base,id:'s0',salaryLabel:'15K起'}]);
  assert.equal(jobs(db).find(j=>j.id==='s0').screen.status,'eligible');
});

test('机会池与看板共用生命周期，允许缺项、只开聊、回执和澄清分别处理', async t => {
  const {db,directory,cv} = automationFixture(t);
  const post = await dashboardPost(t,directory);
  savePreferences(db,{schedule:{accepted:['double_weekend']},allowReviewCategories:['作息']});
  saveJobs(db,[listing]);
  const current = () => readSnapshot(directory).workplaceJobs[0].lifecycle;
  const pool = () => roundReport(directory,'opportunities',{});
  assert.equal(current().phase,'assess');
  saveMatches(db,[{platform:'boss',id:listing.id,resumeId:cv.id,level:'high',role:'开发',
    strengths:['知识库'],reason:'有落地经验',advice:'优先'}]);
  assert.equal(current().phase,'ready');
  assert.equal(pool().counts.ready,1);
  syncHistory(db,[{...history,kind:'contact',initiatedByUser:true}]);
  assert.equal(current().phase,'chat');
  assert.equal(pool().counts.chat,1);
  const submit = {...thread,kind:'apply',authorization:'selected',resumeId:cv.id,
    onlineResumeVersion:'v1',unsentEvidence:'原会话内没有发送简历，岗位页显示可投递'};
  assert.throws(()=>reserveAction(db,{...submit,unsentEvidence:undefined}),/核对简历发送记录/);
  const attempt = reserveAction(db,submit);
  assert.equal(current().phase,'pending');
  assert.equal(pool().total,0);
  assert.equal(reserveAction(db,submit).proceed,false);
  finishAction(db,{id:attempt.id,actionUid:attempt.actionUid,status:'verified',evidence:'投递成功',eventAt:ago(1)});
  assert.equal(current().group,'records');
  const checkedAt = new Date(Date.now()+1000).toISOString();
  saveJobProgress(db,[{...saved,stage:'rejected',checkedAt,evidence:'本岗位不合适'}]);
  assert.equal(current().group,'ended');
  const row = readSnapshot(directory).records[0];
  const mark = {action:'clarify',key:row.key,stageAt:row.stageAt,messageKey:row.messageKey,clarifying:true};
  const updated = await post('record',mark);
  assert.equal(updated.workplaceJobs[0].lifecycle.phase,'clarify');
  assert.equal(updated.records[0].stageProof,'本岗位不合适');
  assert.equal(pool().total,0);
  saveJobProgress(db,[{...saved,stage:'talking',checkedAt:new Date(Date.now()+2000).toISOString()}]);
  assert.equal(current().phase,'talking');
  await post('record',mark,409);
  assert.equal(listHistory(db,null,null,[]).length,2);
});

test('手动登记已有投递不会覆盖凭据或重复登记，结束沟通后新来信恢复待办', async t => {
  const {db,directory} = fixture(t);
  const post = await dashboardPost(t,directory);
  saveJobs(db,[listing,{...listing,id:'manual'}]);
  const apply = {platform:'boss',id:'manual',action:'applied',date:ago(3).slice(0,10),company:listing.company};
  await post('listing',apply,400);
  syncHistory(db,[history]);
  await post('listing',{...apply,date:'2099-01-01'},400);
  const added = await post('listing',apply);
  assert.equal(added.records.length,2);
  assert.ok(added.records.every(r=>r.applied));
  await post('listing',apply,409);
  const row = added.records.find(r=>r.hasThread);
  const end = {key:row.key,action:'archive',archived:true,messageKey:row.messageKey};
  const archived = await post('record',end);
  assert.equal(archived.workplaceJobs.find(job=>job.id===listing.id).lifecycle.group,'ended');
  assert.equal(archived.records.find(r=>r.key===row.key).currentStage,'archived');
  assert.equal(archived.records.filter(r=>r.currentStage==='archived').length,1);
  await post('record',{...end,archived:false});
  assert.ok(!rows(db).some(r=>r.currentStage==='archived'));
  await post('record',end);
  saveMessages(db,[{...thread,id:'hr',direction:'incoming',sentAt:ago(1),text:'可以约个时间吗'}]);
  assert.equal(rows(db).find(r=>r.jobId==='job').needsReply,true);
  assert.equal(readSnapshot(directory).workplaceJobs.find(job=>job.id===listing.id).lifecycle.phase,'reply');
  await post('record',end,409);
  assert.equal(listHistory(db,null,null,[]).length,2);
});

test('未关联来信只能按原账号和公司补关联，投递与聊天都保留且不虚构平台状态', async t => {
  const {db,directory} = fixture(t);
  saveJobs(db,[listing,{...listing,id:'different',company:'另一家公司'}]);
  syncHistory(db,[{...history,threadId:null},{...history,account:'other',threadId:null},
    {...history,jobId:'different',threadId:null}]);
  const incoming = {...base,threadId:'hr-inbox',company:listing.company,
    messages:[{id:'recent',direction:'incoming',text:'本周可以面试吗'}]};
  saveChat(db,incoming);
  const server = createDashboardServer(directory);
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const url=origin+'/api/profile/chats';
  const headers={'X-JobTrail-Profile':'1','Content-Type':'application/json', Origin:origin};
  const [chat]=await (await fetch(url,{headers})).json();
  assert.equal(chat.unlinkedReview,true);
  const {messageKey,choices}=await (await fetch(url+'?pending='+chat.key,{headers})).json();
  assert.equal(choices.length,1);
  const link={key:chat.key,messageKey,action:'link',recordKey:choices[0].key};
  const post=body=>fetch(url,{method:'POST',headers,body:JSON.stringify(body)});
  const invalid=readSnapshot(directory).records.find(r=>r.key!==choices[0].key);
  assert.equal((await post({...link,recordKey:invalid.key})).status,409);
  assert.equal((await post({...link,messageKey:'stale'})).status,409);
  const saved=await (await post(link)).json();
  assert.equal(saved.summary.unlinkedReview,0);
  assert.equal(saved.records.length,3);
  const linked=saved.records.find(r=>r.chatKey===chat.key);
  assert.equal(linked.needsReply,true);
  assert.equal(linked.applied,true);
  assert.equal(linked.stage,'unknown');
  assert.equal((await post(link)).status,409);
  assert.equal(listHistory(db,null,null,[]).length,3);
});

test('手动登记面试后停止投递跟进，分轮保存时间与备注，接受 Offer 后入职', t => {
  const { db, directory } = fixture(t);
  saveJobs(db,[listing]);
  syncHistory(db,[history]);
  saveJobProgress(db,[{ ...saved, stage:'talking' }]);
  saveMessages(db,[out]);
  assert.equal(rows(db)[0].followupReady,true);
  const first = { date:'2026-11-02', time:'14:30', note:'线上初面' };
  const second = { date:'2026-11-06', time:'09:00', note:'线下复试' };
  let item = saveInterview(db,{status:'awaiting_result', ...first},rows(db)[0]);
  assert.equal(rows(db)[0].followupReady,false);
  assert.equal(rows(db,{stage:'talking'}).length,0);
  assert.equal(rows(db,{stage:'awaiting_result'}).length,1);
  assert.throws(() => reserveAction(db,message), /面试流程/);
  const update = (status, changes = {}) => {
    item = saveInterview(db,{id:item.id,version:item.version,status,...changes},rows(db)[0]);
  };
  update('scheduled',{rounds:[first,second]});
  assert.equal(insights(db).summary.interviews,1);
  assert.equal(insights(db).effectiveness.total.interviews,1);
  assert.throws(() => update('scheduled',{rounds:[first]}), /轮次/);
  assert.throws(() => update('scheduled',{rounds:[first,{...second,time:'25:01'}]}), /时间/);
  for (const status of ['interviewing','passed','offer','accepted','onboarded']) update(status);
  const snapshot = readSnapshot(directory);
  assert.equal(snapshot.interviews.length,1);
  const [entry] = snapshot.interviews;
  assert.equal(entry.ended,true);
  assert.deepEqual(entry.rounds,[first,second]);
  assert.deepEqual(entry.history.map(event => event.round),[1,1,2,2,2,2,2,2]);
  assert.equal(snapshot.records[0].currentStage,'onboarded');
  assert.equal(snapshot.platformStats.boss.stages.onboarded,1);
  assert.equal(snapshot.records[0].followupReady,false);
  assert.equal(snapshot.workplaceJobs[0].interviewExcluded,false);
  update('accepted');
  assert.equal(readSnapshot(directory).interviews[0].ended,false);
});

test('旧版面试转入首轮，补录下一轮时保留旧日期、备注与历史时间', t => {
  const { db, directory } = fixture(t);
  const at = ago(20);
  saveSetting(db,'interviews',[{id:'old',version:1,company:'甲公司',title:'开发',status:'passed',
    date:'2026-10-01',note:'首轮反馈',history:[{status:'passed',at}],updatedAt:at}]);
  const [entry] = readSnapshot(directory).interviews;
  assert.deepEqual(entry.rounds,[{date:'2026-10-01',time:null,note:'首轮反馈'}]);
  saveInterview(db,{...entry,status:'scheduled',rounds:[...entry.rounds,{date:'2026-10-07'}]});
  const [updated] = readSnapshot(directory).interviews;
  assert.deepEqual(updated.history[0],{status:'passed',at});
  assert.equal(updated.rounds[0].note,entry.note);
  assert.equal(updated.rounds[1].date,'2026-10-07');
  assert.throws(() => saveInterview(db,{company:'甲 公司',title:'开发',status:'scheduled'}),/已有记录/);
  saveJobs(db,[listing]);
  syncHistory(db,[history]);
  const connected = saveInterview(db,{id:updated.id,version:updated.version,status:updated.status},rows(db)[0]);
  assert.equal(rows(db)[0].interview.id,updated.id);
  assert.equal(readSnapshot(directory).interviews.length,1);
  assert.deepEqual(connected.rounds,updated.rounds);
});

test('长期未回复只归档对应岗位，末次跟进仍有等待期，收到回信自动恢复', t => {
  t.mock.timers.enable({apis:['Date'],now:new Date().setHours(12,0,0,0)});
  const { db, directory } = fixture(t);
  saveJobs(db,[listing,{...listing,id:'another'}]);
  syncHistory(db,[{...history,eventAt:ago(15)}]);
  saveJobProgress(db,[{...saved,checkedAt:ago(12)}]);
  saveMessages(db,[{...out,sentAt:ago(12)}]);
  for (const [anchor,days] of [['sent',8],['follow1',4]]) {
    t.mock.timers.tick(32_000);
    const action = reserveAction(db,{...message,operation:'follow-up:'+anchor});
    finishAction(db,{id:action.id,actionUid:action.actionUid,status:'verified',eventAt:ago(days),evidence:'已跟进'});
    saveMessages(db,[{...out,id:days === 8 ? 'follow1' : 'follow2',sentAt:ago(days)}]);
  }
  const afterSilence=readSnapshot(directory);
  assert.equal(afterSilence.summary.unanswered,1);
  assert.equal(afterSilence.workplaceJobs.find(job=>job.id===listing.id).lifecycle.phase,'unanswered');
  assert.equal(rows(db,{stage:'unanswered'})[0].jobId,'job');
  assert.equal(rows(db,{override:{maxFollowups:3}})[0].followupReady,false);
  assert.equal(jobs(db).find(job => job.id === 'another').screen.status,'eligible');
  savePreferences(db,{followupDays:5});
  assert.equal(rows(db)[0].currentStage,'waiting');
  savePreferences(db,{followupDays:3,maxFollowups:0});
  assert.equal(rows(db)[0].currentStage,'waiting');
  savePreferences(db,{maxFollowups:2});
  saveJobProgress(db,[{...saved,stage:'talking',checkedAt:ago(3),readWithoutReply:false}]);
  assert.equal(rows(db)[0].currentStage,'talking');
  saveJobProgress(db,[{...saved,checkedAt:ago(2)}]);
  assert.equal(rows(db)[0].currentStage,'unanswered');
  saveMessages(db,[{...out,id:'late',direction:'incoming',sentAt:ago(1)}]);
  const [reopened] = rows(db);
  assert.equal(reopened.currentStage,'talking');
  assert.equal(reopened.needsReply,true);
  const afterReply=readSnapshot(directory);
  assert.equal(afterReply.summary.unanswered,0);
  assert.equal(afterReply.workplaceJobs.find(job=>job.id===listing.id).lifecycle.phase,'reply');
});

test('可接受作息多选与首选排序独立，含糊描述和旧非双休标记待核实', t => {
  const { db } = fixture(t);
  saveJobs(db, [
    { ...listing, id:'half', description:'工作安排为每周 5.5 天，周六上半天' },
    { ...listing, id:'double', doubleWeekend:'yes' },
    { ...listing, id:'alternating', description:'工作制度：大小周（大周双休、小周单休）' },
    { ...listing, id:'single', workSchedule:'single_day' },
    { ...listing, id:'rotating', workSchedule:'rotating' },
    { ...listing, id:'unknown', doubleWeekend:'no', description:'暂不保证双休' },
    { ...listing, id:'unclear', description:'双休或大小周，视项目安排' },
  ]);
  saveSetting(db,'preferences',{monthlyMinCny:10000,doubleWeekend:'require'});
  assert.deepEqual(readProfile(db).preferences.schedule,{accepted:['double_weekend'],preferred:null});
  const legacy = jobs(db);
  assert.equal(legacy.find(job => job.id === 'unknown').screen.status,'excluded');

  const choices = { accepted:['five_and_half','double_weekend'], preferred:'double_weekend' };
  const saved = savePreferences(db,{schedule:choices});
  assert.equal(saved.monthlyMinCny,10000);
  assert.deepEqual(saved.schedule,{accepted:['double_weekend','five_and_half'],preferred:'double_weekend'});
  const upcoming = jobs(db);
  assert.deepEqual(upcoming.filter(row => row.screen.status === 'eligible').map(row => row.id),['double','half']);
  assert.deepEqual(upcoming.filter(row => row.screen.status === 'review').map(row => row.id).sort(),['unclear','unknown']);
  assert.equal(upcoming.find(row => row.id === 'rotating').screen.workSchedule,'rotating');
  assert.equal(upcoming.find(row => row.id === 'half').screen.preferredSchedule,false);
  assert.deepEqual(jobs(db,{schedule:{accepted:['alternating','single_day','rotating']}})
    .filter(row => row.screen.status === 'eligible').map(row => row.id).sort(),['alternating','rotating','single']);
  const preferredOnly = jobs(db,{schedule:{accepted:[],preferred:'double_weekend'}});
  assert.equal(preferredOnly[0].id,'double');
  assert.equal(preferredOnly.find(row => row.id === 'unknown').screen.priorityNote,'作息待核实');
  assert.equal(preferredOnly.find(row => row.id === 'unknown').screen.status,'eligible');
});

test('明确的作息别名重新识别旧 JD，保留原文，列表缺失不覆盖已核实的作息', t => {
  const { db } = fixture(t);
  savePreferences(db,{schedule:{accepted:['double_weekend','five_and_half','alternating'],preferred:'double_weekend'}});
  const cases = [
    ['五天 8 小时工作制，按国家法定节假日休息','double_weekend'],
    ['5天8H','double_weekend'],
    ['工作时间：周一至周五','double_weekend'],
    ['每周工作5天','double_weekend'],
    ['周六、周日休息','double_weekend'],
    ['周六上班半天','five_and_half'],
    ['单双休交替','alternating'],
    ['隔周双休','alternating'],
    ['6天8小时工作制','single_day'],
    ['休息按排班','rotating'],
    ['按国家法定节假日休息，月休8天','unknown'],
    ['双休或大小周，视项目安排','unknown'],
    ['双休，具体视项目安排','unknown'],
    ['开发轮休排班系统','unknown'],
    ['没有双休','unknown'],
    ['双休；单休','unknown'],
  ];
  for (const [description, expected] of cases) assert.equal(jobWorkSchedule({description, workSchedule:'unknown'}),expected,description);
  saveJobs(db,[{...listing,workSchedule:'unknown',description:cases[0][0]}]);
  assert.equal(jobs(db)[0].screen.status,'eligible');
  assert.match(jobs(db)[0].screen.workScheduleEvidence,/五天 8 小时工作制/);
  const patch = detailPatch(listing,{status:'found', detail:{...listing,description:'负责知识库',workScheduleEvidence:'周末双休'}});
  assert.equal(patch.workSchedule,'double_weekend');
  assert.equal(patch.workScheduleEvidence,'周末双休');
  saveJobs(db,[patch]);
  saveJobs(db,[{platform:'boss',id:'job',workSchedule:'unknown'}]);
  assert.equal(jobs(db)[0].screen.workSchedule,'double_weekend');
  assert.equal(jobs(db)[0].workScheduleEvidence,'周末双休');
});

test('作息专项补录集中处理未跟踪且未排除的岗位，保存已确认作息并轮转未知项',async t=>{
  const { db,directory }=fixture(t);
  savePreferences(db,{schedule:{accepted:['double_weekend'],preferred:null}});
  const missing = {...listing,description:undefined};
  const receipts=saveJobs(db,[{...missing,id:'needed'},{...missing,id:'tracked'},{...missing,id:'excluded'},
    {...missing,id:'unknown'},{...listing,id:'confirmed',description:'每周工作五天'}]
    .map(job=>({...job,url:'https://www.zhipin.com/job_detail/'+job.id+'.html'}))).receipts;
  syncHistory(db,[{...history,jobId:'tracked',threadId:'tracked'}]);
  saveRoundReport(db,'search',{roundId:'schedule',observed:{boss:receipts.map(r=>r.id)},receipts,
    assessments:[{platform:'boss',id:'excluded',status:'excluded',reason:'岗位方向不符合'}]});
  const plan=repairPlan(db,'boss','A',{reason:'schedule'});
  assert.deepEqual(plan.items.map(row=>row.id).sort(),['needed','unknown']);
  const result=await supplement(null,{...base,directory,reason:'schedule'},async (_,row)=>({status:'found',patch:detailPatch(row,{status:'found',detail:{...listing,description:row.id==='needed'?'五天 8 小时工作制':'AI应用研发'}})}));
  assert.equal(result.saved,1);
  assert.equal(jobs(db).find(row=>row.id==='needed').screen.workSchedule,'double_weekend');
  assert.deepEqual(repairPlan(db,'boss','A',{reason:'schedule'}).items.map(row=>row.id),['unknown']);
});

test('同公司历史记录和招聘主体缺失保留待核实，专项队列重新纳入旧记录', t => {
  const {db,directory}=fixture(t);
  savePreferences(db,{schedule:{accepted:['double_weekend'],preferred:null}});
  const receipts=saveJobs(db,['history','company','unfit'].map(id=>({...listing,id,url:'https://www.zhipin.com/job_detail/'+id+'.html'}))).receipts;
  const report=saveRoundReport(db,'search',{roundId:'review-company',observed:{boss:receipts.map(r=>r.id)},receipts,
    assessments:[{platform:'boss',id:'history',status:'excluded',reason:'已有沟通或投递公司：甲公司'},
      {platform:'boss',id:'company',status:'excluded',reason:'招聘主体未披露，无法确认新公司身份'},
      {platform:'boss',id:'unfit',status:'excluded',reason:'实际职责为销售'}]});
  assert.equal(report.total.final.review,2);
  assert.equal(report.total.final.excluded,1);
  assert.equal(report.total.reviewCategories.find(r=>r.label==='公司条件').count,1);
  const saved=db.prepare("SELECT body FROM round_reports WHERE kind='search' AND round_id='review-company'").get();
  const body=JSON.parse(saved.body);
  for(const row of body[0].rows.filter(row=>row.id==='history'||row.id==='company')){
    const reason=row.id==='history'?'已有沟通或投递公司：甲公司':'招聘主体未披露，无法确认新公司身份';
    row.assessment={status:'excluded',reason};row.matchAssessment={status:'excluded',reason};
  }
  db.prepare("UPDATE round_reports SET body=? WHERE kind='search' AND round_id='review-company'").run(JSON.stringify(body));
  assert.equal(readSnapshot(directory).dailyReport.search.total.final.excluded,3);
  const recheck=readSnapshot(directory).workplaceJobs.find(j=>j.id==='company').searchHistory[0].recheck;
  assert.equal(recheck.category,'公司条件');
  assert.deepEqual(repairPlan(db,'boss','A',{reason:'schedule'}).items.map(row=>row.id).sort(),['company','history']);
});

test('月薪原文优先于同批或历史导入的起薪数字，只有新起薪时不沿用旧原文', t => {
  const {db}=fixture(t);
  savePreferences(db,{monthlyMinCny:10000,allowReviewCategories:['薪资']});
  assert.equal(monthlyFloor('6千-1万元/月'),6000);
  assert.equal(monthlyFloor('12-18万元/年'),null);
  const row={...listing,salaryLabel:'6千-1万元/月',monthlyMinCny:10000};
  saveJobs(db,[row]);
  assert.equal(jobs(db)[0].monthlyMinCny,6000);
  assert.equal(jobs(db)[0].screen.status,'excluded');
  db.prepare("UPDATE jobs SET body=json_set(body,'$.monthlyMinCny',10000)").run();
  assert.equal(jobs(db)[0].applicationCheck.allowed,false);
  saveJobs(db,[{platform:'boss',id:listing.id,monthlyMinCny:11000}]);
  assert.equal(jobs(db)[0].salaryLabel,undefined);
  assert.equal(jobs(db)[0].screen.status,'eligible');
  saveJobs(db,[{platform:'boss',id:listing.id,salaryLabel:'面议'}]);
  assert.equal(jobs(db)[0].screen.status,'review');
});

test('补采作息时新核实的低起薪和跨界人数覆盖旧条件，原岗位正文保留', async t => {
  const {db,directory}=fixture(t);
  savePreferences(db,{monthlyMinCny:10000,companySize:{mode:'require',minEmployees:100},
    allowReviewCategories:['公司条件','薪资'],schedule:{accepted:['double_weekend']}});
  saveJobs(db,[{...listing,salaryLabel:'12-18K',companySize:{minEmployees:100,maxEmployees:499}}]);
  const result=await supplement(null,{...base,directory,reason:'schedule'},async (_,row)=>({
    status:'found',patch:detailPatch(row,{status:'found',detail:{...listing,description:'周末双休',salaryLabel:'8-12K',size:'50人至150人'}})
  }));
  assert.equal(result.saved,1);
  const [j]=jobs(db);
  assert.equal(j.description,listing.description);
  assert.equal(j.monthlyMinCny,8000);
  assert.equal(j.screen.companySizeFit,'partial');
  assert.equal(j.applicationCheck.allowed,false);
});

test('招聘月薪下限须落在期望范围内，搜索、持久化报告和看板不再按上限放行', t => {
  const {db,directory}=fixture(t);
  savePreferences(db,{monthlyMinCny:10000,monthlyMaxCny:20000});
  assert.equal(monthlyCeiling('8-15K·13薪'),15000);
  assert.equal(monthlyCeiling('8千-1.2万'),12000);
  assert.equal(monthlyCeiling('8000-10000元/月'),10000);
  assert.equal(monthlyCeiling('30-50万/年'),null);
  assert.equal(monthlyCeiling('150-300元/天'),null);
  assert.equal(monthlyCeiling('8K起'),null);
  const entries=[{...listing,id:'overlap',monthlyMinCny:8000,salaryLabel:'8-15K'},
    {...listing,id:'boundary',monthlyMinCny:null,salaryLabel:'6千-1万'},
    {...listing,id:'wide',monthlyMinCny:null,salaryLabel:'6000-12000元/月'},
    {...listing,id:'upper-overlap',monthlyMinCny:18000,salaryLabel:'18-25K'},
    {...listing,id:'too-low',monthlyMinCny:8000,salaryLabel:'8-9K'},
    {...listing,id:'too-high',monthlyMinCny:22000,salaryLabel:'22-30K'},
    {...listing,id:'fits',monthlyMinCny:10000,salaryLabel:'10-18K'},
    {...listing,id:'max',monthlyMinCny:null,salaryLabel:'20-30K'},
    {...listing,id:'unknown',monthlyMinCny:null,salaryLabel:'面议'}];
  const batch=saveSearchBatch(db,{platform:'boss',account:'A',jobs:entries});
  const listings=jobs(db);
  for (const id of ['overlap','boundary','wide','too-low']) {
    const j = listings.find(j=>j.id===id);
    assert.equal(j.screen.status,'excluded');
    assert.deepEqual(j.screen.reasons,['薪资下限不足']);
    assert.equal(j.applicationCheck.allowed,false);
  }
  assert.deepEqual(batch.detailIds.sort(),['fits','max','unknown','upper-overlap']);
  assert.equal(listings.find(j=>j.id==='unknown').screen.status,'review');
  assert.equal(listings.find(j=>j.id==='too-high').screen.status,'excluded');
  const report=saveRoundReport(db,'search',{roundId:'salary-overlap',observed:{boss:entries.map(j=>j.id)},receipts:batch.receipts,
    assessments:[{platform:'boss',id:'overlap',status:'matched',reason:'岗位职责符合简历'}]});
  assert.deepEqual(report.total.final,{matched:0,review:1,excluded:5,already:0,unassessed:3});
  const body=JSON.parse(db.prepare("SELECT body FROM round_reports WHERE kind='search' AND round_id='salary-overlap'").get().body);
  const old=body[0].rows.find(row=>row.id==='overlap');
  Object.assign(old,{initial:'excluded',assessment:{status:'excluded',reason:'薪资下限不足'},screenReasons:['薪资下限不足'],matchAssessment:null});
  const boundary=body[0].rows.find(row=>row.id==='boundary');
  Object.assign(boundary,{initial:'excluded',assessment:{status:'excluded',reason:'薪资下限不足'},screenReasons:['薪资下限不足','作息待核实'],matchAssessment:null});
  const wide=body[0].rows.find(row=>row.id==='wide');
  Object.assign(wide,{initial:'review',assessment:{status:'excluded',reason:'实际职责为销售'},screenReasons:['薪资区间待核实'],matchAssessment:{status:'excluded',reason:'实际职责为销售'}});
  db.prepare("UPDATE round_reports SET body=? WHERE kind='search' AND round_id='salary-overlap'").run(JSON.stringify(body));
  const snapshot=readSnapshot(directory);
  const observation=id=>snapshot.workplaceJobs.find(j=>j.id===id).searchHistory[0];
  assert.equal(observation('overlap').status,'excluded');
  assert.equal(observation('overlap').initial,'excluded');
  assert.deepEqual(observation('overlap').screenReasons,['薪资下限不足']);
  assert.equal(observation('boundary').status,'excluded');
  assert.deepEqual(observation('boundary').screenReasons,['薪资下限不足','作息待核实']);
  assert.equal(observation('wide').reason,'实际职责为销售');
  assert.deepEqual(snapshot.dailyReport.search.total.final,report.total.final);
  assert.equal(JSON.parse(db.prepare("SELECT body FROM round_reports WHERE kind='search' AND round_id='salary-overlap'").get().body)[0].rows.find(row=>row.id==='overlap').assessment.reason,'薪资下限不足');
});
