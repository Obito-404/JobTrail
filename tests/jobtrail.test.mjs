import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  openStore, listPipeline, listJobs, saveJobs, saveResume, saveCompany, readProfile, savePreferences, saveGrant,
  saveMatches, reserveAction, finishAction, saveMessages, saveJobProgress, syncHistory, listHistory, saveSetting, saveFavorite,
  chats, saveChat, listMessages,
} from '../.agents/skills/job-search/scripts/store.mjs';
import { bossImporter, bossTime } from '../.agents/skills/job-search/scripts/boss-archive.mjs';
import { collectBossChats } from '../.agents/skills/job-search/scripts/boss-chat.mjs';
import { publicJobUrl } from '../.agents/skills/job-search/scripts/job-links.mjs';
import { insights } from '../.agents/skills/job-search/scripts/insights.mjs';
import { saveThreadSettings } from '../.agents/skills/job-search/scripts/followups.mjs';
import { supplement } from '../.agents/skills/job-search/scripts/supplement.mjs';
import { repairPlan, recordSync } from '../.agents/skills/job-search/scripts/repair.mjs';
import { monthlyFloor, detailPatch } from '../.agents/skills/job-search/scripts/detail-page.mjs';
import { backupStore, restoreStore, listBackups } from '../.agents/skills/job-search/scripts/backup.mjs';
import { createDashboardServer } from '../dashboard/serve.mjs';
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
  const {db}=fixture(t);
  saveJobs(db,[listing]);
  const opening={...message,operation:'first',greetingStyle:'problem'};
  assert.throws(()=>reserveAction(db,{...opening,text:'我做过{项目}'}),/占位符/);
  assert.throws(()=>reserveAction(db,{...opening,operation:'reply:msg'}),/首次/);
  const pending=reserveAction(db,opening);
  assert.equal(chats(db).length,0);
  finishAction(db,{id:pending.id,status:'verified',evidence:'发送成功',eventAt:ago(2)});
  assert.equal(chats(db)[0].messages[0].source,'verified');
  assert.equal(chats(db)[0].messages[0].variant,'解决难题');
  const second=reserveAction(db,{...message,operation:'second'});
  finishAction(db,{id:second.id,status:'verified',evidence:'发送成功',eventAt:ago(1)});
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
  saveCompany(db,{ name:'甲 公 司',mode:'blocked' });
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
  finishAction(db,{id:action.id,status:'verified',evidence:'投递成功',eventAt:ago(1)});
  assert.equal(rows(db)[0].stage,'waiting');
  assert.equal(reserveAction(db,submit).proceed,false);
  assert.throws(()=>reserveAction(db,{...submit,jobId:'job2'}),/上限/);
  saveJobProgress(db,[{...saved,stage:'interview',checkedAt:ago(0)}]);
  assert.equal(rows(db)[0].stage,'interview');
  assert.equal(rows(db)[0].readWithoutReply,true);
  assert.equal(listHistory(db,null,null,[]).length,1);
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
  finishAction(db,{id:action.id,status:'verified',evidence:'已发送',eventAt:ago(4)});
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

test('备份带附件，恢复前保留回退点，拒绝损坏备份和未确认恢复', async t => {
  const { db, directory } = fixture(t);
  const file=join(directory,'resume.txt');
  writeFileSync(file,'test');
  saveResume(db,directory,{...resume,file});
  saveJobs(db,[listing]);
  saveSetting(db,'dashboardHome',{lat:23,lng:114});
  const backup=await backupStore(directory);
  assert.equal(backup.attachments,1);
  await assert.rejects(restoreStore(directory,{id:backup.id}),/确认/);
  saveCompany(db,{name:'甲公司',mode:'blocked'});
  const result=await restoreStore(directory,{id:backup.id,confirm:true});
  assert.ok(result.previousBackup);
  assert.equal(listBackups(directory).length,2);
  assert.equal(readProfile(db).preferences.companies.length,0);
  assert.equal(readFileSync(readProfile(db).resumes[0].file,'utf8'),'test');
  writeFileSync(join(backup.path,'jobs.sqlite'),'bad');
  await assert.rejects(restoreStore(directory,{id:backup.id,confirm:true}),/校验/);
  assert.equal(jobs(db).length,1);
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
