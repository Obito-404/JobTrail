import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  openStore, saveActiveAccount, savePreferences, saveResume, saveJobs, saveMatches,
  reserveAction, finishAction, pendingActions, listActions,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { clickReserved } from '../.agents/skills/jobtrail/scripts/workflows/browser.mjs';
import { startSearch, searchStatus } from '../.agents/skills/jobtrail/scripts/workflows/search.mjs';
import { backupStore, restoreStore } from '../.agents/skills/jobtrail/scripts/backup.mjs';
import { automationStatus } from '../.agents/skills/jobtrail/scripts/automation.mjs';
import { outboundStatus, saveOutbound } from '../.agents/skills/jobtrail/scripts/outbound.mjs';

function fixture(t) {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-01T04:00:00Z')});
  const dir = mkdtempSync(join(tmpdir(),'jobtrail-recovery-'));
  const connections = [];
  const connect = () => {
    const db = openStore(DatabaseSync,dir,true);
    connections.push(db);
    return db;
  };
  t.after(() => {
    for (const db of connections) if (db.isOpen) db.close();
    rmSync(dir,{recursive:true,force:true});
  });
  const db = connect();
  const platforms = ['boss','51job'];
  for (const platform of platforms) saveActiveAccount(db,{platform,account:'demo',label:'demo',evidence:'模拟账号'});
  savePreferences(db,{roles:['软件工程师'],platforms,locations:['上海'],monthlyMinCny:10000});
  const cv = saveResume(db,dir,{label:'模拟简历',content:'软件开发',facts:['软件项目']});
  const jobs = platforms.flatMap(platform => ['A','B','C','D','E'].map(id=>({
    platform,id,title:'软件工程师',description:'软件开发岗位',company:'模拟企业'+id,location:'上海',monthlyMinCny:14000,
  })));
  saveJobs(db,jobs);
  saveMatches(db,jobs.map(({id,platform})=>({id,platform,resumeId:cv.id,role:'软件工程师',level:'high',
    strengths:['软件项目'],reason:'软件项目相关',advice:'核对'})));
  const request = (jobId,platform='boss') => ({platform,account:'demo',jobId,kind:'apply',authorization:'selected',
    resumeId:cv.id,onlineResumeVersion:'v1'});
  return {db,dir,connect,request,advance:()=>t.mock.timers.tick(40_000)};
}

const receipt = ({id,actionUid}) => ({id,actionUid,status:'verified',evidence:'在原岗位核实已投递'});
const page = (jobId,click) => ({
  evaluate:async fn=>fn.name==='readControls' ? ['投递简历'] :
    {identity:'demo',href:'https://www.zhipin.com/job_detail/'+jobId+'.html'},
  click,
});
const send = (db,action,browser) => clickReserved(browser,db,{...action,label:'投递简历'});
const site = db => automationStatus(db).sites.find(s=>s.platform==='boss');

test('同一搜岗请求跨连接重试返回原任务和检查点，参数冲突不新建',t=>{
  const {db,connect}=fixture(t);
  const input={platforms:['boss'],requestId:'search-1'};
  const first=startSearch(db,input);
  const other=connect();
  const replay=startSearch(other,{requestId:'search-1',platforms:['boss']});
  assert.equal(replay.replayed,true);
  assert.equal(replay.round.id,first.round.id);
  assert.equal(replay.nextBatchId,first.nextBatchId);
  assert.throws(()=>startSearch(db,{...input,platforms:['51job']}),/requestId/);
  assert.throws(()=>startSearch(db,{...input,requestId:'  '}),/requestId/);
  assert.equal(searchStatus(other).open.length,1);
  assert.notEqual(startSearch(db,{...input,requestId:'search-2'}).round.id,first.round.id);
});

test('登记请求绑定原内容，明确失败后重试原请求仍然返回原结果',t=>{
  const {db,connect,request,advance}=fixture(t);
  const input={...request('A'),requestId:'apply-1'};
  const first=reserveAction(db,input);
  const other=connect();
  const replay=reserveAction(other,{requestId:'apply-1',...request('A')});
  assert.equal(replay.actionUid,first.actionUid);
  assert.equal(replay.proceed,false);
  assert.equal(replay.replayed,true);
  assert.throws(()=>reserveAction(db,{...input,jobId:'B'}),/requestId/);
  assert.throws(()=>reserveAction(db,{...request('A'),onlineResumeVersion:'v2'}),/内容已变化/);
  const failed={...receipt(first),status:'failed',evidence:'未点击'};
  finishAction(other,failed);
  advance();
  assert.equal(reserveAction(db,input).status,'failed');
  assert.equal(site(db).sends,1);
  const next=reserveAction(db,{...input,requestId:'apply-2'});
  assert.equal(next.proceed,true);
  assert.notEqual(next.actionUid,first.actionUid);
  assert.equal(finishAction(db,receipt(first)).conflict,true);
  assert.equal(pendingActions(other)[0].actionUid,next.actionUid);
});

test('并发请求只有一次实际点击，超时后凭原标识核实，重复或矛盾回执不改终态',async t=>{
  const {db,connect,request}=fixture(t);
  const other=connect();
  const first=reserveAction(db,request('A'));
  const duplicate=reserveAction(other,request('A'));
  assert.equal(duplicate.id,first.id);
  assert.equal(duplicate.proceed,false);
  let clicks=0;
  const browser=page('A',async()=>{
    clicks++;
    assert.ok(pendingActions(other)[0].attemptedAt);
    throw new Error('模拟平台超时');
  });
  await assert.rejects(send(db,{id:first.id},browser),/actionUid/);
  await assert.rejects(send(db,{...first,actionUid:'wrong'},browser),/actionUid/);
  const attempts=await Promise.allSettled([send(db,first,browser),send(other,first,browser)]);
  assert.equal(attempts.filter(a=>a.reason?.message==='模拟平台超时').length,1);
  assert.equal(clicks,1);
  assert.equal(site(db).sends,1);
  assert.equal(site(db).pendingAttempts,1);
  for (const wrong of [{actionUid:undefined},{actionUid:'wrong'},{jobId:'B'},{account:'other'},{platform:'51job'}]) {
    assert.throws(()=>finishAction(db,{...receipt(first),...wrong}),/不一致/);
  }
  assert.throws(()=>finishAction(db,{...receipt(first),status:'failed'}),/platformRejected/);
  const pending={...receipt(first),status:'pending',evidence:'正在核实原岗位'};
  finishAction(db,pending);
  assert.equal(finishAction(other,pending).replayed,true);
  assert.equal(finishAction(db,receipt(first)).status,'verified');
  assert.equal(finishAction(other,receipt(first)).replayed,true);
  const late=finishAction(other,{...receipt(first),status:'failed',evidence:'迟到的错误'});
  assert.equal(late.status,'verified');
  assert.equal(late.conflict,true);
  assert.equal(listActions(db,'boss','demo',[])[0].evidence,receipt(first).evidence);
  assert.equal(site(db).pendingAttempts,0);
});

test('回滚丢失已投回执会暂停外发，多次恢复后不复用编号，迟到回执不能记到新岗位',async t=>{
  const {db,dir,request,connect,advance}=fixture(t);
  const snapshot=await backupStore(dir);
  const sent=reserveAction(db,request('A'));
  finishAction(db,receipt(sent));
  db.close();
  const result=await restoreStore(dir,{id:snapshot.id,confirm:true});
  assert.equal(result.missingReceipts,1);
  assert.ok(result.previousBackup);
  await restoreStore(dir,{id:snapshot.id,confirm:true});
  const fresh=connect();
  assert.throws(()=>reserveAction(fresh,request('C')),/暂停所有外发/);
  saveOutbound(fresh,{paused:false,revision:outboundStatus(fresh).revision});
  advance();
  const replacement=reserveAction(fresh,request('C'));
  assert.ok(replacement.id>sent.id);
  assert.throws(()=>finishAction(fresh,receipt(sent)),/不存在/);
  assert.throws(()=>finishAction(fresh,{...receipt(sent),id:replacement.id}),/actionUid/);
  assert.equal(pendingActions(fresh)[0].jobId,'C');
});

test('恢复的待核实动作只允许核对回执，原请求重放不会再次登记',async t=>{
  const {db,dir,request,connect}=fixture(t);
  const input={...request('A'),requestId:'apply-restore'};
  const first=reserveAction(db,input);
  const snapshot=await backupStore(dir);
  db.close();
  await restoreStore(dir,{id:snapshot.id,confirm:true});
  const fresh=connect();
  assert.equal(reserveAction(fresh,input).replayed,true);
  assert.equal(pendingActions(fresh)[0].stage,'restored');
  await assert.rejects(send(fresh,first,null),/仅可核实/);
  assert.throws(()=>finishAction(fresh,{...receipt(first),status:'failed'}),/platformRejected/);
  assert.equal(finishAction(fresh,receipt(first)).status,'verified');
});

test('旧版备份缺少请求表和动作标识，恢复时补齐标识，禁止按旧编号操作',async t=>{
  const {db,dir,request,connect}=fixture(t);
  const original=reserveAction(db,request('A'));
  db.exec("DROP TABLE operation_requests; UPDATE actions SET body=json_remove(body,'$.actionUid')");
  const snapshot=await backupStore(dir);
  db.close();
  await restoreStore(dir,{id:snapshot.id,confirm:true});
  const fresh=connect();
  const [restored]=pendingActions(fresh);
  assert.ok(restored.actionUid);
  assert.notEqual(restored.actionUid,original.actionUid);
  assert.throws(()=>finishAction(fresh,receipt(original)),/actionUid/);
  assert.throws(()=>finishAction(fresh,{...receipt(original),actionUid:undefined}),/actionUid/);
  await assert.rejects(send(fresh,restored,null),/仅可核实/);
  assert.equal(finishAction(fresh,receipt(restored)).status,'verified');
  const input={platforms:['boss'],requestId:'new-search'};
  const search=startSearch(fresh,input);
  assert.equal(startSearch(fresh,input).round.id,search.round.id);
});

test('同一平台累计三笔待核实点击，跨日仍拦新登记和已登记点击，核实后自动解除',async t=>{
  const {db,request,advance,connect}=fixture(t);
  const waiting=reserveAction(db,request('D'));
  const actions=[];
  let clicks=0;
  for (const id of ['A','B','C']) {
    advance();
    const action=reserveAction(db,request(id));
    actions.push(action);
    await send(db,action,page(id,async()=>{clicks++;}));
  }
  t.mock.timers.tick(86_400_000);
  const fresh=connect();
  assert.equal(site(fresh).outboundBlocked,true);
  assert.equal(site(fresh).pendingAttempts,3);
  assert.equal(reserveAction(fresh,request('A')).proceed,false);
  assert.throws(()=>reserveAction(fresh,request('E')),/3 笔外发结果待核实/);
  const browser=page('D',async()=>{clicks++;});
  await assert.rejects(send(fresh,waiting,browser),/3 笔外发结果待核实/);
  assert.equal(clicks,3);
  assert.equal(site(fresh).sends,0);
  assert.equal(reserveAction(fresh,request('A','51job')).proceed,true);
  finishAction(fresh,receipt(actions[0]));
  assert.equal(site(db).outboundBlocked,false);
  advance();
  await send(fresh,waiting,browser);
  assert.equal(clicks,4);
});
