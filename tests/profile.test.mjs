import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createDashboardServer } from '../dashboard/serve.mjs';
import { readSnapshot } from '../dashboard/snapshot.mjs';
import { readDashboardProfile, saveDashboardProfile } from '../dashboard/profile-service.mjs';
import {
  openStore, saveResume, readProfile, savePreferences, saveSetting, saveJobs, reserveAction,
  finishAction, listJobs, saveMatches, saveCompany, syncHistory,
} from '../.agents/skills/job-search/scripts/store.mjs';

const draft = { id: null, label: '测试简历', content: '工作经历\n负责知识库试点', facts: ['支持内部检索'] };
const listing = { platform:'boss',id:'1',company:'测试公司',title:'开发',location:'深圳',monthlyMinCny:12000 };
const submit = { kind:'apply',platform:'boss',jobId:'1',account:'test',authorization:'selected' };
function fixture(t, create = true) {
  const parent = resolve(tmpdir());
  const directory = mkdtempSync(join(parent, 'jobtrail-profile-test-'));
  const db = create ? openStore(DatabaseSync, directory, true) : null;
  t.after(() => {
    if (db?.isOpen) db.close();
    if (dirname(directory) === parent && basename(directory).startsWith('jobtrail-profile-test-')) {
      rmSync(directory, { recursive:true, force:true });
    }
  });
  return { db, directory };
}

async function http(t, directory) {
  const server = createDashboardServer(directory);
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = (path = '/api/profile', headers = {}) =>
    fetch(origin + path, {headers:{'X-JobTrail-Profile':'1', ...headers}});
  const post = (data, from = origin, path = '/api/profile') => fetch(origin + path, {
    method:'POST', body:JSON.stringify(data), headers:{ Origin:from, 'Content-Type':'application/json', 'X-JobTrail-Profile':'1' },
  });
  return { get, post, origin, send: (path, body) => post(body, origin, path) };
}

test('实时试算只读所选平台，区分已跟踪和未知条件，返回值不包含档案与岗位原文', async t => {
  const {db,directory}=fixture(t);
  const {send,post}=await http(t,directory);
  saveResume(db,directory,draft);
  savePreferences(db,{platforms:['boss'],monthlyMinCny:10000});
  saveJobs(db,[{...listing,description:'不公开的岗位原文'},{...listing,id:'2',monthlyMinCny:10000},
    {...listing,id:'3',monthlyMinCny:null},{...listing,platform:'liepin'}]);
  syncHistory(db,[{platform:'boss',jobId:'1',account:'A',evidence:'投递成功'}]);
  const input={preferences:{monthlyMinCny:12000}};
  const path='/api/profile/preview';
  const res=await send(path,input);
  assert.equal(res.status,200);
  const data=await res.json();
  assert.deepEqual(data.before,{total:3,eligible:2,untracked:1,review:1,excluded:0});
  assert.deepEqual(data.after,{total:3,eligible:1,untracked:0,review:1,excluded:1});
  assert.equal(data.jobs[0].tracked,true);
  assert.ok(!JSON.stringify(data).includes('不公开的岗位原文') && !JSON.stringify(data).includes('支持内部检索'));
  assert.equal((await post(input,'https://other.invalid',path)).status,403);
  assert.equal((await send(path,{preferences:{applyGrants:[]}})).status,400);
  assert.equal((await send(path,{preferences:{maxDistanceKm:-1}})).status,400);
  const empty=await (await send(path,{preferences:{platforms:[]}})).json();
  assert.equal(empty.after.total,0);
  assert.equal(readProfile(db).preferences.monthlyMinCny,10000);
  assert.deepEqual(readProfile(db).preferences.platforms,['boss']);
});

test('网页收藏与屏蔽独立生效，取消后保留历史，拒绝外站和错误公司',async t=>{
  const {db,directory}=fixture(t);
  const {send,post}=await http(t,directory);
  const path='/api/listing';
  saveJobs(db,[listing,{...listing,id:'2'}]);
  const item={platform:'boss',id:'1',company:listing.company};
  const mark={...item,action:'favorite',favorite:true};
  const block={...item,action:'block',blocked:true};
  assert.equal((await post(mark,'https://other.invalid',path)).status,403);
  assert.equal((await send(path,{...block,company:'其他公司'})).status,409);
  assert.equal((await send(path,{...mark,favorite:1})).status,400);
  const added=await (await send(path,mark)).json();
  assert.equal(added.summary.favorites,1);
  assert.equal(added.events.length,0);
  const blocked=await (await send(path,block)).json();
  assert.ok(blocked.workplaceJobs.every(j=>j.blocked && !j.eligible));
  assert.throws(()=>reserveAction(db,submit),/黑名单/);
  const cleared=await (await send(path,{...block,blocked:false})).json();
  assert.ok(cleared.workplaceJobs.every(j=>!j.blocked && j.eligible));
  assert.equal(cleared.summary.favorites,1);
  assert.equal((await (await send(path,{...mark,favorite:false})).json()).summary.favorites,0);
});

test('未投递的旧简历可单独预览和恢复，保留新版本，恢复前检查确认和并发修改',async t=>{
  const {db,directory}=fixture(t);
  const {get,send,origin}=await http(t,directory);
  saveJobs(db,[listing]);
  const old=saveResume(db,directory,draft);
  const second=saveDashboardProfile(directory,{resume:{...draft,id:old.id,content:'新版经历'}}).resume;
  const path='/api/profile/version?id='+old.id;
  assert.equal((await fetch(origin+path)).status,403);
  assert.equal((await get('/api/profile/version?id=invalid')).status,404);
  assert.equal((await (await get(path)).json()).content,draft.content);
  assert.ok(!JSON.stringify(await (await get()).json()).includes('负责知识库试点'));
  assert.ok(!JSON.stringify(readSnapshot(directory)).includes('新版经历'));
  assert.throws(()=>reserveAction(db,{...submit,resumeId:old.id,onlineResumeVersion:'v1'}),/已变化/);
  const restore='/api/profile/restore';
  const input={id:old.id,currentId:second.id};
  assert.equal((await send(restore,input)).status,400);
  assert.equal(readProfile(db).resumes[0].id,second.id);
  const current=saveResume(db,directory,{...draft,label:'第三版简历'});
  assert.equal((await send(restore,{...input,confirm:true})).status,409);
  const res=await send(restore,{...input,currentId:current.id,confirm:true});
  const data=await res.json();
  assert.equal(data.resume.id,old.id);
  assert.equal(data.history.length,3);
  assert.equal(data.history.filter(item=>item.current).length,1);
  assert.equal(readProfile(db).resumes[0].id,old.id);
  assert.equal(readProfile(db).resumes.length,1);
});

test('仅有要点的旧版不可直接替换简历，历史原件必须同源读取且校验通过',async t=>{
  const {db,directory}=fixture(t);
  const file=join(directory,'old.txt');
  writeFileSync(file,'原件内容');
  const attachment=saveResume(db,directory,{label:'附件版',facts:['原件要点'],file});
  db.prepare('INSERT INTO resumes VALUES (?,?,?)').run('legacy',JSON.stringify({label:'精简版',facts:['旧要点']}),new Date().toISOString());
  const current=saveResume(db,directory,draft);
  const {origin,get,send}=await http(t,directory);
  const restore=id=>send('/api/profile/restore',{id,currentId:current.id,confirm:true});
  assert.equal((await restore('legacy')).status,400);
  assert.deepEqual((await (await get('/api/profile/version?id=legacy')).json()).facts,['旧要点']);
  const path='/api/profile/version/attachment?id='+attachment.id;
  assert.equal((await fetch(origin+path)).status,403);
  assert.equal((await get('/api/profile/attachment?id='+attachment.id)).status,409);
  assert.equal(await (await get(path)).text(),'原件内容');
  writeFileSync(attachment.file,'原件已变化');
  assert.equal((await get(path)).status,409);
  assert.equal((await restore(attachment.id)).status,400);
  assert.equal(readProfile(db).resumes[0].id,current.id);
});

test('空库网页初次填写简历及偏好，未编辑的默认值不丢失', async t => {
  const { directory } = fixture(t, false);
  const { get, post } = await http(t,directory);
  const first = await (await get()).json();
  assert.equal(first.resume, null);
  assert.equal(first.preferences.monthlyMinCny, null);
  const response = await post({ versions:first.versions, resume:{...draft,content:'测试正文'.repeat(3200)},
    preferences:{ locations:['东莞','深圳'],monthlyMinCny:0,companySize:{mode:'require',minEmployees:50},roles:['AI 开发'] } });
  assert.equal(response.status,200);
  const updated = await response.json();
  const db = openStore(DatabaseSync,directory);
  try {
    const profile = readProfile(db);
    assert.equal(profile.resumes.length,1);
    assert.equal(profile.resumes[0].id,updated.resume.id);
    assert.equal(profile.resumes[0].content.length,12800);
    assert.equal(profile.preferences.monthlyMinCny,0);
    assert.equal(profile.preferences.followupDays,3);
    assert.equal(profile.preferences.companySize.minEmployees,50);
  } finally { db.close(); }
});

test('仅改偏好不重建简历，分别合并来自聊天和看板的不同字段', t => {
  const { db, directory } = fixture(t);
  const version = saveResume(db,directory,draft);
  savePreferences(db,{locations:['东莞'],educationMax:'bachelor',monthlyMinCny:10000});
  const before = readDashboardProfile(directory);
  saveCompany(db,{name:'某公司',mode:'blocked'});
  const prefs = { preferredAreas:['南城街道'],excludedAreas:['某镇'],preferredDistanceKm:5,maxDistanceKm:15,
    unknownDistance:'keep',platforms:['boss','zhaopin'],doubleWeekend:'prefer',roles:['应用开发'],
    required:['自研'],preferred:['弹性工作'],followupDays:4,maxFollowups:0,monthlyMinCny:null };
  const result = saveDashboardProfile(directory,{versions:before.versions,preferences:prefs});
  assert.equal(result.resume.id,version.id);
  assert.equal(result.preferences.educationMax,'bachelor');
  assert.equal(result.preferences.companies[0].mode,'blocked');
  for (const [key,value] of Object.entries(prefs)) assert.deepEqual(readProfile(db).preferences[key],value);
});

test('同字段冲突和非法数据不会部分覆盖简历或偏好', async t => {
  const { db,directory }=fixture(t);
  const version=saveResume(db,directory,draft);
  const { get,post }=await http(t,directory);
  const {versions}=await (await get()).json();
  savePreferences(db,{monthlyMinCny:12000});
  const edited={...draft,id:version.id,label:'新简历'};
  const conflict=await post({versions,resume:edited,preferences:{monthlyMinCny:18000}});
  assert.equal(conflict.status,409);
  assert.deepEqual((await conflict.json()).conflicts,['monthlyMinCny']);
  assert.equal(readProfile(db).resumes[0].id,version.id);
  const newer=saveResume(db,directory,{...draft,label:'聊天更新'});
  assert.equal((await post({versions,resume:edited,preferences:{maxFollowups:1}})).status,409);
  assert.equal(readProfile(db).preferences.maxFollowups,2);
  assert.equal((await post({versions,resume:{...edited,id:newer.id},preferences:{maxDistanceKm:10,preferredDistanceKm:20}})).status,400);
  assert.equal(readProfile(db).resumes[0].id,newer.id);
  assert.equal((await post({versions,preferences:{companies:[{name:'A 公司',mode:'prefer'},{name:'a公司',mode:'blocked'}]}})).status,400);
  assert.equal((await post({versions,resume:{...edited,id:newer.id,facts:[]},preferences:{roles:['未生效']}})).status,400);
  assert.deepEqual(readProfile(db).preferences.roles,[]);
});

test('档案接口限同源访问，隔离文件路径、私钥和持续授权，不嵌入快照',async t=>{
  const { db,directory } = fixture(t);
  const file=join(directory,'example.txt');
  writeFileSync(file,'测试附件字节');
  const saved=saveResume(db,directory,{...draft,file});
  saveSetting(db,'dashboardHome',{address:'模拟住址',lat:22,lng:113});
  saveSetting(db,'dashboardAmapKey','local-secret');
  saveSetting(db,'replyGrants',[{account:'private-account',platform:'boss'}]);
  const { get,post,origin }=await http(t,directory);
  const res=await get();
  assert.equal(res.headers.get('cache-control'),'no-store');
  const data=await res.json();
  const body=JSON.stringify(data);
  assert.equal(data.resume.attachment,'example.txt');
  assert.equal(data.homeLabel,'模拟住址');
  for(const hidden of ['local-secret','private-account','applyGrants','replyGrants','sha256','"file":','"lat":']) {
    assert.ok(!body.includes(hidden));
  }
  assert.equal((await fetch(origin+'/api/profile')).status,403);
  assert.equal((await get('/api/profile',{Origin:'http://localhost:5000'})).status,403);
  assert.equal((await post({preferences:{locations:['X']},versions:data.versions},'https://other.invalid')).status,403);
  assert.equal((await post({resume:{...draft,id:saved.id,file}})).status,400);
  assert.equal((await post({versions:data.versions,preferences:{applyGrants:[]}})).status,400);
  assert.equal((await get('/api/profile/attachment?id=wrong')).status,409);
  assert.equal(await (await get('/api/profile/attachment?id='+saved.id)).text(),'测试附件字节');
  for (const path of ['/','/api/dashboard']) {
    const html=await (await get(path)).text();
    assert.ok(!html.includes('负责知识库试点') && !html.includes('模拟住址'));
  }
  assert.ok(!JSON.stringify(readSnapshot(directory)).includes('支持内部检索'));
});

test('网页改正文保留历史投递引用和附件，阻止误投旧附件并使匹配结果过期', t=>{
  const {db,directory}=fixture(t);
  const file=join(directory,'source.txt');
  writeFileSync(file,draft.content);
  const old=saveResume(db,directory,{...draft,file});
  saveJobs(db,[listing,{...listing,id:'2'}]);
  saveMatches(db,[{platform:'boss',id:'1',resumeId:old.id,level:'high',role:'开发',strengths:['试点'],reason:'已上线',advice:'优先'}]);
  const action=reserveAction(db,{...submit,resumeId:old.id,resumeMethod:'file'});
  finishAction(db,{id:action.id,status:'verified',evidence:'投递成功'});
  const update=saveDashboardProfile(directory,{resume:{...draft,id:old.id,content:'新的正文'}});
  assert.ok(update.resume.id !== old.id);
  assert.equal(update.resume.fileOutdated,true);
  assert.equal(readProfile(db).resumes.length,1);
  assert.equal(readProfile(db).resumes[0].content,'新的正文');
  assert.equal(JSON.parse(db.prepare('SELECT body FROM resumes WHERE id=?').get(old.id).body).content,draft.content);
  assert.equal(listJobs(db,null,{},['1'])[0].matchStale,true);
  assert.throws(()=>reserveAction(db,{...submit,jobId:'2',resumeId:update.resume.id,resumeMethod:'file'}),/更新附件/);
});
