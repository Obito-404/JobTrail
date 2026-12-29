import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, saveActiveAccount, savePreferences, saveResume, saveJobs, listJobs } from '../.agents/skills/jobtrail/scripts/store.mjs';
import { saveRoundReport, dailyRoundReport } from '../.agents/skills/jobtrail/scripts/round-reports.mjs';
import { listOpportunities } from '../.agents/skills/jobtrail/scripts/lifecycle.mjs';
import { saveMatches } from '../.agents/skills/jobtrail/scripts/listings.mjs';
import { backupStore, restoreStore } from '../.agents/skills/jobtrail/scripts/backup.mjs';
import { outboundStatus, saveOutbound } from '../.agents/skills/jobtrail/scripts/outbound.mjs';
import { saveSearchBatch } from '../.agents/skills/jobtrail/scripts/search-batch.mjs';
import { assessSearch, finishSearch, searchStatus, startSearch } from '../.agents/skills/jobtrail/scripts/workflows/search.mjs';

const account={platform:'boss',account:'demo'};
const job=id=>({id,title:'工程师',company:'模拟企业',location:'上海',description:'开发项目',monthlyMinCny:13000});
const match=(id,resumeId)=>({id,resumeId,level:'high',role:'工程师',strengths:['开发'],reason:'项目符合',advice:'推荐'});

function fixture(t,override) {
  const dir=mkdtempSync(join(tmpdir(),'jobtrail-search-'));
  const db=openStore(DatabaseSync,dir,true);
  const handles=[db];
  t.after(()=>{
    for (const handle of handles) if (handle.isOpen) handle.close();
    rmSync(dir,{recursive:true,force:true});
  });
  saveActiveAccount(db,{...account,evidence:'测试'});
  savePreferences(db,{platforms:['boss'],roles:['工程师'],locations:['上海']});
  const cv=saveResume(db,dir,{label:'模拟简历',content:'开发经历',facts:['项目开发']});
  const start=startSearch(db,{override});
  const input={...account,roundId:start.round.id,batchId:start.nextBatchId};
  return {dir,db,cv,input,handles};
}

test('本地复核优先读已有详情，上一批移出机会池后继续下一批不漏岗',t=>{
  const {db,input,cv}=fixture(t);
  saveSearchBatch(db,{...input,jobs:[job('b'),{id:'a',company:'甲',title:'工程师'},job('c')]});
  const query=after=>listOpportunities(db,[],{phase:'assess',after,limit:1});
  const first=query(null);
  assert.equal(first.rows[0].id,'b');
  saveMatches(db,[{...match('b',cv.id),platform:'boss'}]);
  const next=query(first.nextAfter);
  assert.equal(next.rows[0].id,'c');
  const last=query(next.nextAfter);
  assert.equal(last.rows[0].id,'a');
  assert.equal(last.nextAfter,null);
});

test('恢复搜岗只提示读取本批列表之后保存的新鲜详情，仍须逐项评估',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const {dir,db,input,handles,cv}=fixture(t);
  const batch={...input,jobs:[job('a'),job('b'),job('c')]};
  saveSearchBatch(db,batch);
  t.mock.timers.tick(1000);
  saveJobs(db,[{platform:'boss',id:'b',description:'已打开并核实的岗位详情'},
    {platform:'boss',id:'c',description:'   '}]);
  db.close();
  const reopened=openStore(DatabaseSync,dir,true);
  handles.push(reopened);
  const status=searchStatus(reopened,input);
  assert.deepEqual(status.next.savedDetailIds,['b']);
  assert.deepEqual(status.next.visitIds,['a','c']);
  assert.equal(status.remaining,3);
  assert.equal(status.total.final.matched,0);
  t.mock.timers.tick(24*60*60_000);
  assert.deepEqual(searchStatus(reopened,input).next.visitIds,['a','b','c']);
  assessSearch(reopened,{...input,matches:[match('a',cv.id),match('b',cv.id)],blocked:[{id:'c',reason:'无正文'}]});
  assert.equal(searchStatus(reopened,input).next,null);
});

test('恢复备份同时回到相应批次，不能解除本机的外发暂停',async t=>{
  const {dir,db,input}=fixture(t);
  saveSearchBatch(db,{...input,jobs:[job('a')]});
  const backup=await backupStore(dir);
  saveSearchBatch(db,{...input,batchId:'later',jobs:[job('b')]});
  const pause=saveOutbound(db,{paused:true});
  await restoreStore(dir,{id:backup.id,confirm:true});
  assert.equal(outboundStatus(db).paused,true);
  assert.notEqual(outboundStatus(db).revision,pause.revision);
  const status=searchStatus(db,input);
  assert.equal(status.total.found,1);
  assert.deepEqual(status.next.detailIds,['a']);
});

test('分十批提交 200 岗，重试不增加计数，不接受旧协议部分覆盖',t=>{
  const {db,input}=fixture(t);
  let batchId=input.batchId;
  for(let i=0;i<10;i++){
    const jobs=Array.from({length:20},(_,n)=>job(String(i*20+n)));
    const batch={...input,batchId,jobs,checkpoint:'第'+(i+1)+'页'};
    const result=saveSearchBatch(db,batch);
    assert.equal(result.round.revision,i+2);
    assert.equal(result.total.added,20*(i+1));
    assert.equal(saveSearchBatch(db,batch).replayed,true);
    const reordered=jobs.map(({id,...fields})=>({...fields,id}));
    assert.ok(saveSearchBatch(db,{...batch,jobs:reordered}).replayed);
    assert.throws(()=>saveSearchBatch(db,{...batch,jobs:jobs.slice(0,1)}),/不同内容/);
    batchId=result.nextBatchId;
  }
  assert.throws(()=>saveSearchBatch(db,{...input,batchId:null,jobs:[job('x')]}),/batchId/);
  assert.throws(()=>saveRoundReport(db,'search',{roundId:input.roundId,revision:42,observed:{boss:[]},receipts:[]}),/增量/);
  const status=searchStatus(db,input);
  assert.equal(status.total.found,200);
  assert.equal(status.remaining,200);
  assert.equal(status.lastBatch.checkpoint,'第10页');
  assert.equal(status.next.detailIds.length,20);
  assert.equal(dailyRoundReport(db,status.round.day).search.total.unique,200);
});

test('断点恢复、批内和跨批重复、补齐未知编号、阻塞及评估重试',t=>{
  const {db,dir,input,cv,handles}=fixture(t);
  const first=saveSearchBatch(db,{...input,jobs:[job('a'),job('a'),job('b')],missingId:2});
  const second={...input,batchId:first.nextBatchId,jobs:[job('a'),job('c')],resolvedMissing:1};
  assert.throws(()=>saveSearchBatch(db,{...second,resolvedMissing:3}),/补齐/);
  assert.equal(listJobs(db,null,{},[]).length,2);
  assert.deepEqual(saveSearchBatch(db,second).detailIds,['c']);
  const result={...input,matches:[match('a',cv.id)],blocked:[{id:'b',reason:'页面不可用'}]};
  assessSearch(db,result);
  db.close();
  const reopened=openStore(DatabaseSync,dir,true);
  handles.push(reopened);
  assert.equal(searchStatus(reopened).open[0].roundId,input.roundId);
  assert.ok(assessSearch(reopened,result).replayed);
  const status=searchStatus(reopened,input);
  assert.equal(status.total.found,6);
  assert.equal(status.total.missingId,1);
  assert.equal(status.total.duplicates,2);
  assert.equal(status.total.added,3);
  assert.equal(status.total.final.matched,1);
  assert.equal(status.blocked[0].reason,'页面不可用');
  assert.deepEqual(status.next.detailIds,['c']);
  assert.throws(()=>finishSearch(reopened,input),/未核对/);
  assert.throws(()=>assessSearch(reopened,{...input,matches:[match('c',cv.id)]}),/本批/);
  assessSearch(reopened,{...input,batchId:second.batchId,matches:[match('c',cv.id)]});
  assert.equal(finishSearch(reopened,input).total.final.matched,2);
  assert.equal(searchStatus(reopened).open.length,0);
  assert.ok(finishSearch(reopened,input).finished);
  assert.throws(()=>saveSearchBatch(reopened,{...input,batchId:'new',jobs:[]}),/已结束/);
});

test('匹配、统计和任务进度原子提交，账号、偏好和简历变化时拒绝续跑',t=>{
  for (const change of ['账号','偏好','简历']) {
    const {db,dir,input,cv}=fixture(t);
    saveSearchBatch(db,{...input,jobs:[job('a'),job('b')]});
    assert.throws(()=>assessSearch(db,{...input,matches:[match('a',cv.id)],blocked:[{id:'b',reason:''}]}),/阻塞原因/);
    assert.equal(listJobs(db,null,{},['a'])[0].match,undefined);
    assert.equal(searchStatus(db,input).remaining,2);
    if(change==='账号') saveActiveAccount(db,{...account,account:'new',evidence:'换号'});
    if(change==='偏好') savePreferences(db,{locations:['北京']});
    if(change==='简历') saveResume(db,dir,{label:'新版本',content:'新经历',facts:['经验']});
    assert.throws(()=>saveSearchBatch(db,{...input,batchId:'next',jobs:[]}),/已变化/);
  }
});

test('增量搜索的临时条件不改写简历匹配，新批次不会让旧判断盖过较新的处理记录',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-01-02T04:00:00Z')});
  const {db,input,cv}=fixture(t,{locations:['上海','北京']});
  assert.deepEqual(searchStatus(db,input).override,{locations:['上海','北京']});
  saveSearchBatch(db,{...input,jobs:[job('a')]});
  assert.throws(()=>assessSearch(db,{...input,matches:[match('a',cv.id)]}),/临时条件/);
  assessSearch(db,{...input,assessments:[{id:'a',status:'matched',reason:'相关经历'}]});
  assert.equal(listJobs(db,null,{},['a'])[0].match,undefined);
  t.mock.timers.tick(5);
  saveRoundReport(db,'search',{roundId:'other',observed:{boss:['a']},receipts:[{...account,id:'a',wasNew:false}],
    assessments:[{...account,id:'a',status:'already',reason:'已处理'}]});
  t.mock.timers.tick(5);
  saveSearchBatch(db,{...input,batchId:'other',jobs:[job('b')]});
  assert.equal(listOpportunities(db,[]).rows.find(r=>r.id==='a').phase,'verify');
});

test('旧版累计协议仍可用，遗漏上一批会回滚，不覆盖先前版本',t=>{
  const {db}=fixture(t);
  const receipts=saveSearchBatch(db,{...account,jobs:[job('x'),job('y')]}).receipts;
  const legacy={roundId:'legacy',observed:{boss:['x','y']},receipts};
  const saved=saveRoundReport(db,'search',legacy);
  assert.throws(()=>saveRoundReport(db,'search',{...legacy,observed:{boss:['y']},revision:2}),/遗漏/);
  assert.throws(()=>saveRoundReport(db,'search',{...legacy,receipts:receipts.slice(1),revision:2}),/遗漏/);
  assert.deepEqual(saveRoundReport(db,'search',legacy),saved);
  const assessment={platform:'boss',id:'x',status:'matched',reason:'相关经历'};
  saveRoundReport(db,'search',{...legacy,revision:2,assessments:[assessment]});
  const next=saveRoundReport(db,'search',{...legacy,revision:3,assessments:[{...assessment,id:'y'}]});
  assert.equal(next.total.final.matched,2);
});
