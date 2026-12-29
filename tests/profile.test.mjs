import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createDashboardServer } from '../dashboard/serve.mjs';
import { readSnapshot } from '../dashboard/snapshot.mjs';
import { readDashboardProfile, saveDashboardProfile } from '../dashboard/profile-service.mjs';
import { layoutResume } from '../dashboard/resume-layout.mjs';
import { extractPdfText } from '../dashboard/resume-pdf.mjs';
import {
  openStore, saveResume, readProfile, savePreferences, saveSetting, saveJobs, reserveAction,
  finishAction, listJobs, saveMatches, saveCompany, syncHistory, saveChat, greetingDraft,
  dataRevision, saveActiveAccount, saveMessages, setting, manualApplyGrant, transaction,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { backupStore, restoreStore } from '../.agents/skills/jobtrail/scripts/backup.mjs';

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

function client(directory) {
  const script=fileURLToPath(new URL('../.agents/skills/jobtrail/scripts/jobs.mjs',import.meta.url));
  const env={...process.env,JOBTRAIL_DATA_DIR:directory};
  delete env.JOBTRAIL_RUN_ID;
  return (cmd,input,expected=0)=>{
    const args=['--no-warnings',script,cmd,'--data-dir',directory];
    if(input!==undefined)args.push('--input','-');
    const result=spawnSync(process.execPath,args,{env,input:JSON.stringify(input),encoding:'utf8',windowsHide:true});
    assert.equal(result.status,expected,result.stderr||result.stdout);
    return JSON.parse(result.stdout);
  };
}

test('聊天与网页共用字段版本，异字段可合并，同字段双向拦截且简历不被部分覆盖',async t=>{
  const {directory,db}=fixture(t);
  const cli=client(directory);
  const {get,post}=await http(t,directory);
  const original=saveResume(db,directory,draft);
  const initial=cli('profile');
  const page=await (await get()).json();
  assert.deepEqual(page.versions,initial.versions);
  const update=await post({preferences:{roles:['工程师']},versions:page.versions,
    resume:{...draft,id:original.id,content:'新的项目经历'}});
  assert.equal(update.status,200);
  const saved=await update.json();
  const stale=cli('prefs-save',{roles:['旧方向'],locations:['广州'],versions:initial.versions},1);
  assert.deepEqual(stale.conflicts,['roles']);
  assert.equal(stale.status,409);
  assert.deepEqual(readProfile(db).preferences.locations,[]);
  assert.equal(cli('prefs-save',{roles:['无版本']},1).status,409);
  assert.equal(cli('resume-save',{...draft,currentId:original.id},1).status,409);
  assert.equal(cli('resume-save',draft,1).status,409);
  cli('prefs-save',{locations:['深圳'],versions:initial.versions});
  const cv=cli('resume-save',{...draft,currentId:saved.resume.id,content:'更新后的项目经历'});
  const latest=await (await get()).json();
  assert.equal(latest.resume.id,cv.id);
  assert.deepEqual(latest.preferences.locations,['深圳']);
  assert.deepEqual(latest.preferences.roles,['工程师']);
  const conflict=await post({versions:saved.versions,preferences:{locations:['杭州']},resume:saved.resume});
  assert.equal(conflict.status,409);
  assert.deepEqual((await conflict.json()).conflicts,['locations','resume']);
  assert.deepEqual((await (await get()).json()).preferences,latest.preferences);
  const info=cli('profile');
  assert.deepEqual(info.versions,latest.versions);
  assert.equal(info.resumes[0].content,latest.resume.content);
});

test('聊天不能沿用换号前的直投资格或在清空下限时覆盖网页新改的薪酬上限',async t=>{
  const {db,directory}=fixture(t);
  const cli=client(directory);
  const {get,post}=await http(t,directory);
  const account=id=>saveActiveAccount(db,{platform:'boss',account:id,label:'同名账号',evidence:'已核实'});
  account('a');
  cli('prefs-save',{roles:['开发'],locations:['深圳'],platforms:['boss'],monthlyMinCny:12000});
  const {versions}=cli('profile');
  assert.equal((await post({versions,preferences:{monthlyMaxCny:20000}})).status,200);
  assert.deepEqual(cli('prefs-save',{versions,monthlyMinCny:0},1).conflicts,['monthlyMaxCny']);
  const before=cli('profile');
  account('b');
  assert.deepEqual(cli('manual-apply-save',{mode:'direct',versions:before.versions},1).conflicts,['manualApply']);
  assert.equal(cli('manual-apply-save',{mode:'direct'},1).status,409);
  assert.equal(manualApplyGrant(db,'boss','b'),null);
  const fresh=await (await get()).json();
  assert.equal(fresh.preferences.monthlyMaxCny,20000);
  cli('manual-apply-save',{mode:'direct',versions:fresh.versions});
  assert.equal((await (await get()).json()).preferences.manualApply,'direct');
  assert.ok(manualApplyGrant(db,'boss','b'));
});

test('数据版本与提交原子生效，回滚和后台心跳不刷新，备份恢复不能复用旧快照',async t=>{
  const {db,directory}=fixture(t);
  const {get}=await http(t,directory);
  const read=async()=> (await get('/api/dashboard')).json();
  const check=before=>get('/api/dashboard?since='+before.dataRevision+'&day='+before.summary.day);
  const before=await read();
  assert.equal((await check(before)).status,204);
  assert.equal((await get('/api/dashboard?since='+before.dataRevision+'&day=2000-01-01')).status,200);
  saveSetting(db,'workerLease',{time:Date.now()});
  assert.equal(dataRevision(db),before.dataRevision);
  const other=openStore(DatabaseSync,directory);
  try {
    assert.throws(()=>transaction(db,()=>{
      savePreferences(db,{roles:['将回滚']});
      assert.notEqual(dataRevision(db),before.dataRevision);
      assert.equal(dataRevision(other),before.dataRevision);
      throw new Error('模拟中断');
    }),/模拟中断/);
  } finally {other.close();}
  assert.equal((await check(before)).status,204);
  const backup=await backupStore(directory);
  const cli=client(directory);
  cli('prefs-save',{roles:['开发']});
  const after=await (await check(before)).json();
  assert.equal(after.setup.roles,true);
  assert.equal(after.dataRevision,cli('revision').dataRevision);
  assert.equal((await check(after)).status,204);
  await restoreStore(directory,{id:backup.id,confirm:true});
  const restored=await (await check(after)).json();
  assert.equal(restored.setup.roles,false);
  assert.notEqual(restored.dataRevision,before.dataRevision);
});

test('首次打开空看板不建库，后台首次写入后可读，关联岗位的聊天和统计口径一致',async t=>{
  const {directory}=fixture(t,false);
  const {get}=await http(t,directory);
  const cli=client(directory);
  const empty=await (await get('/api/dashboard')).json();
  assert.equal(empty.dataRevision,'empty');
  assert.equal(openStore(DatabaseSync,directory),null);
  const db=openStore(DatabaseSync,directory,true);
  try {
    savePreferences(db,{platforms:['boss'],locations:['深圳'],roles:['开发']});
    saveJobs(db,[listing]);
    saveMessages(db,[{platform:'boss',account:'test',jobId:listing.id,threadId:'thread',id:'a',
      direction:'incoming',text:'模拟招呼',sentAt:new Date().toISOString()}]);
  } finally {db.close();}
  const live=await (await get('/api/dashboard?since=empty&day='+empty.summary.day)).json();
  assert.equal(live.records.length,1);
  assert.equal(live.workplaceJobs[0].tracked,true);
  const {generatedAt,...summary}=cli('summary');
  assert.deepEqual({...live.summary,generatedAt:undefined},{...summary,generatedAt:undefined});
  assert.deepEqual(live.effectiveness,cli('analytics'));
  assert.equal(cli('prefs-preview',{}).after.untracked,0);
  const pool=cli('opportunities');
  assert.equal(pool.counts.ready,0);
  assert.equal(pool.rows[0].phase,'chat');
  assert.equal(live.workplaceJobs[0].lifecycle.phase,pool.rows[0].phase);
});

test('独立偏好页不返回简历或版本，提交偏好不保存简历草稿',async t=>{
  const {db,directory}=fixture(t);
  saveResume(db,directory,draft);
  const {get,send}=await http(t,directory);
  const path='/api/profile/preferences';
  const current=await (await get(path)).json();
  assert.ok(!('resume' in current || 'history' in current));
  const result=await (await send(path,{versions:current.versions,preferences:{locations:['佛山']},
    resume:{...draft,content:'未保存的草稿'}})).json();
  assert.deepEqual(result.preferences.locations,['佛山']);
  assert.ok(!('resume' in result || 'history' in result));
  const after=readDashboardProfile(directory);
  assert.equal(after.resume.content,draft.content);
  assert.equal(after.history.length,1);
});

test('手动搜岗直投只授权保存时选中的账号，预览、换号和其他字段保存都不扩大范围',async t=>{
  const {db,directory}=fixture(t);
  const {get,send}=await http(t,directory);
  const path='/api/profile/preferences';
  const load=async()=> (await get(path)).json();
  const save=(view,preferences)=>send(path,{versions:view.versions,preferences});
  const account=(platform,id)=>saveActiveAccount(db,{platform,account:id,label:'测试账号',evidence:'已核实'});
  const filters={roles:['开发'],locations:['深圳'],platforms:['boss']};
  savePreferences(db,filters);
  const initial=await load();
  assert.equal(initial.preferences.manualApply,'ask');
  assert.equal((await save(initial,{manualApply:'direct',locations:['广州']})).status,400);
  assert.deepEqual(readProfile(db).preferences.locations,['深圳']);
  account('boss','test-internal-a');
  account('liepin','test-internal-b');
  assert.equal((await save(initial,{manualApply:'direct'})).status,409);
  const ready=await load();
  assert.equal(JSON.stringify(ready.manualApplyAccounts).includes('test-internal'),false);
  assert.equal((await send('/api/profile/preview',{preferences:{manualApply:'direct'}})).status,200);
  assert.equal(setting(db,'manualApply',null),null);
  const direct=await (await save(ready,{manualApply:'direct'})).json();
  assert.equal(direct.preferences.manualApply,'direct');
  assert.deepEqual(direct.manualApplyAccounts.filter(a=>a.authorized).map(a=>a.platform),['boss']);
  assert.deepEqual(readProfile(db,undefined,{brief:true}).manualApply,{mode:'direct',platforms:['boss']});
  assert.ok(manualApplyGrant(db,'boss','test-internal-a'));
  assert.equal(setting(db,'applyGrants',null),null);
  assert.equal(setting(db,'automationPlan',null),null);
  const more=await (await save(direct,{platforms:['boss','liepin']})).json();
  assert.equal(manualApplyGrant(db,'liepin','test-internal-b'),null);
  account('boss','test-internal-c');
  assert.equal(manualApplyGrant(db,'boss','test-internal-a'),null);
  assert.equal(manualApplyGrant(db,'boss','test-internal-c'),null);
  assert.equal((await save(more,{manualApply:'direct'})).status,409);
  const renewed=await (await save(await load(),{manualApply:'direct'})).json();
  assert.ok(manualApplyGrant(db,'boss','test-internal-c'));
  assert.ok(manualApplyGrant(db,'liepin','test-internal-b'));
  assert.equal((await save(renewed,{manualApply:'skip'})).status,200);
  assert.equal(manualApplyGrant(db,'liepin','test-internal-b'),null);
  assert.deepEqual(readProfile(db).manualApply,{mode:'skip',platforms:[]});
  assert.equal((await save(await load(),{manualApply:'invalid'})).status,400);
});

test('网页待核实偏好试算即时反映勾选，保存后跨会话读取相同条件',async t=>{
  const {db,directory}=fixture(t);
  savePreferences(db,{platforms:['boss'],schedule:{accepted:['double_weekend'],preferred:null},
    companySize:{mode:'require',bands:['20-99']}});
  saveJobs(db,[{...listing,id:'unknown',workSchedule:'unknown'},{...listing,id:'known',workSchedule:'single_day'}]);
  const {get,send}=await http(t,directory);
  const profile=await (await get('/api/profile/preferences')).json();
  assert.deepEqual(profile.preferences.allowReviewCategories,[]);
  assert.ok(!profile.allowedReviewCategoryLabels.includes('投递状态'));
  const preview=async labels=>(await (await send('/api/profile/preview',{preferences:{allowReviewCategories:labels}})).json()).after;
  assert.equal((await preview(['作息'])).reviewAllowed,0);
  const both=await preview(['公司条件','作息']);
  assert.equal(both.reviewAllowed,1);
  assert.equal(both.reviewAllowedUntracked,1);
  assert.equal(both.excluded,1);
  assert.deepEqual(readProfile(db).preferences.allowReviewCategories,[]);
  const saved=await send('/api/profile/preferences',{versions:profile.versions,preferences:{allowReviewCategories:['公司条件','作息']}});
  assert.equal(saved.status,200);
  assert.deepEqual(readDashboardProfile(directory).preferences.allowReviewCategories,['作息','公司条件']);
  assert.deepEqual(readSnapshot(directory).allowReviewCategories,['作息','公司条件']);
});

test('简历编辑器保留段落和样式，匹配只读正文，版本恢复和导出使用同一份数据',async t=>{
  const {directory,db}=fixture(t);
  const first=saveResume(db,directory,draft);
  const {post,send,get}=await http(t,directory);
  const editor=await get('/resume-document.mjs');
  assert.equal(editor.status,200);
  assert.match(editor.headers.get('content-type'),/javascript/);
  assert.match(await editor.text(),/mountDocument/);
  const content='林一航\n项目经历\n响应效率提升 32%\n\n教育经历\n示例大学';
  const format=[{kind:'title'},{kind:'section'},{kind:'bullet',bold:[[7,10]]},{kind:'body'},
    {kind:'section',pageBreak:true},{kind:'sub'}];
  const typography={theme:'ink',density:'compact',size:10};
  const resume={...draft,id:first.id,content,format,typography};
  for(const invalid of [[],[{kind:'img'},...format.slice(1)],[{kind:'title',bold:[[0,99]]},...format.slice(1)],
    [{kind:'body',html:'<b>test</b>'},...format.slice(1)]]){
    assert.equal((await post({resume:{...resume,format:invalid}})).status,400);
    assert.equal((await send('/api/profile/resume-layout',{content,format:invalid})).status,400);
  }
  assert.equal((await post({resume:{...resume,typography:{...typography,theme:'url(x)'}}})).status,400);
  assert.equal(readDashboardProfile(directory).history.length,1);
  const stored=await (await post({resume})).json();
  assert.deepEqual(stored.resume.format,format);
  assert.deepEqual(stored.resume.typography,typography);
  const match=readProfile(db).resumes[0];
  assert.equal(match.content,content);
  assert.ok(!('format' in match || 'typography' in match));
  const input={content,format,...typography};
  const plan=layoutResume(input);
  assert.equal(plan.flow.length,6);
  assert.equal(plan.pages.length,2);
  assert.equal(plan.pages[1].runs[0].text,'教育经历');
  assert.ok(plan.pages[0].runs.some(r=>r.text==='32%' && r.bold));
  const bytes=await (await send('/api/profile/resume-pdf',input)).arrayBuffer();
  const pdf=await extractPdfText(Buffer.from(bytes));
  assert.equal(pdf.pageCount,2);
  assert.match(pdf.content,/林一航.*响应效率提升\s*32%.*示例大学/s);
  await send('/api/profile/restore',{id:first.id,currentId:stored.resume.id,confirm:true});
  const restored=await (await send('/api/profile/restore',{currentId:first.id,id:stored.resume.id,confirm:true})).json();
  assert.deepEqual(restored.resume,stored.resume);
});

test('导出草稿与编辑器共用中文 A4 分页，原件、要点和数据库不变',async t=>{
  const {db,directory}=fixture(t);
  saveResume(db,directory,draft);
  const before=readDashboardProfile(directory);
  const {send,post,origin}=await http(t,directory);
  const data={content:'李小文\nAI 应用开发\n工作经历\n### 应用工程师 2022.08 - 至今\n- 工单效率提高 **30%**。\n---\n## 教育经历\n计算机应用',
    theme:'green',density:'compact',size:10};
  const path='/api/profile/resume-pdf';
  assert.equal((await post(data,'https://example.com',path)).status,403);
  assert.equal((await send(path,{content:'   '})).status,400);
  assert.equal((await send(path,{...data,theme:'invalid'})).status,400);
  assert.equal((await send(path,{...data,size:0})).status,400);
  const layout=await (await send('/api/profile/resume-layout',data)).json();
  assert.equal(layout.pages.length,2);
  assert.ok(layout.pages[0].runs.some(r=>r.text==='30%' && r.bold));
  assert.ok(layout.pages[1].runs.some(r=>r.text==='教育经历'));
  const pdf=await send(path,data);
  assert.equal(pdf.headers.get('content-type'),'application/pdf');
  assert.equal(pdf.headers.get('cache-control'),'no-store');
  const bytes=Buffer.from(await pdf.arrayBuffer());
  assert.ok(bytes.toString('latin1').startsWith('%PDF-'));
  assert.ok(bytes.toString('latin1').includes('/FontFile'));
  const text=await extractPdfText(bytes);
  assert.equal(text.pageCount,layout.pages.length);
  assert.match(text.content,/李小文.*工单效率提高\s*30%.*教育经历.*计算机应用/s);
  assert.doesNotMatch(text.content,/支持内部检索|测试简历|负责知识库试点|\*\*/);
  const upload=body=>fetch(origin+'/api/profile/import-pdf',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/pdf','X-JobTrail-Profile':'1'},body});
  assert.equal((await upload('not a PDF')).status,400);
  assert.deepEqual(await (await upload(bytes)).json(),text);
  assert.deepEqual(readDashboardProfile(directory),before);
});

test('PDF 清理可关闭，原页码和重复页眉不影响新分页，日期与章节保留',()=>{
  const content=['林小云','应用开发工程师','工作经历','负责多部门工单系统开发及上线后日常运维，','完成多系统集成。',
    '1 / 2','','林小云 应用开发工程师 工作经历（续）','项目经历','平台建设','教育经历','信息工程','2020.09 - 2024.06','2 / 2'].join('\n');
  const blocks=clean=>layoutResume({content,clean}).pages.flatMap(p=>p.runs);
  const cleaned=blocks(true);
  assert.ok(cleaned.some(r=>r.index===3 && r.end===4));
  assert.ok(cleaned.some(r=>r.text==='工作经历（续）' && r.bold));
  assert.ok(!cleaned.some(r=>r.text==='1 / 2'));
  assert.ok(blocks(false).some(r=>r.text==='1 / 2'));
  const date=cleaned.find(r=>r.text==='2020.09 - 2024.06');
  assert.equal(date.y,cleaned.find(r=>r.text==='信息工程').y);
  assert.ok(date.x>300);
  const long=layoutResume({content:'## 项目经历\n'+'中文开发工作'.repeat(900)+'\n'+'A'.repeat(200)});
  assert.ok(long.pages.length>1);
  assert.ok(long.pages.every(p=>p.runs.length>1 && p.runs.every(r=>r.y>0 && r.y<long.height)));
  assert.equal(long.pages.flatMap(p=>p.runs).filter(r=>r.index===2).map(r=>r.text).join(''),'A'.repeat(200));
});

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
  assert.deepEqual(data.before,{total:3,eligible:2,untracked:1,review:1,excluded:0,reviewAllowed:0,reviewAllowedUntracked:0});
  assert.deepEqual(data.after,{total:3,eligible:1,untracked:0,review:1,excluded:1,reviewAllowed:0,reviewAllowedUntracked:0});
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

test('本轮搜岗与网页共用初筛，临时调整和跨会话保存分别生效', async t => {
  const { db, directory } = fixture(t);
  const { get, send } = await http(t, directory);
  const script = fileURLToPath(new URL('../.agents/skills/jobtrail/scripts/jobs.mjs', import.meta.url));
  function cli(command, input, ...options) {
    const args = [script, command, '--data-dir', directory, ...options];
    if (input !== undefined) args.push('--input', '-');
    return JSON.parse(execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', ...args], {
      input: JSON.stringify(input), encoding: 'utf8', windowsHide: true,
    }));
  }

  assert.deepEqual(cli('profile').search.missing, ['工作地点', '求职方向', '薪酬范围']);
  cli('prefs-save', { locations: ['东莞'], roles: ['AI 应用'], platforms: ['boss'], monthlyMinCny: 10000,
    monthlyMaxCny: 18000, schedule: { accepted: ['double_weekend', 'five_and_half'] } });
  saveJobs(db, [
    { ...listing, id: 'dongguan', location: '东莞', workSchedule: 'double_weekend' },
    { ...listing, id: 'shenzhen', workSchedule: 'five_and_half' },
    { ...listing, id: 'review' },
    { ...listing, id: 'excluded', location: '广州', workSchedule: 'double_weekend' },
  ]);
  const original = cli('profile');
  assert.deepEqual(original.search.missing, []);
  assert.match(original.search.summary, /东莞.*AI 应用.*10000–18000 元\/月.*双休.*5\.5 天.*BOSS/);

  const temporary = { locations: ['东莞', '深圳'] };
  const round = cli('profile', temporary);
  assert.match(round.search.summary, /东莞、深圳/);
  assert.deepEqual(round.preferences.locations, ['东莞']);
  const jobs = cli('jobs', temporary, '--platform', 'boss');
  assert.deepEqual(Object.fromEntries(jobs.map(job => [job.id, job.screen.status])), {
    dongguan: 'eligible', shenzhen: 'eligible', review: 'review', excluded: 'excluded',
  });
  assert.deepEqual(jobs.find(job => job.id === 'review').screen.reasons, ['作息待核实']);

  const trial = await (await send('/api/profile/preview', { preferences: temporary })).json();
  assert.deepEqual(trial.search, round.search);
  assert.deepEqual(trial.exclusions, [{ reason: '工作地点不符', count: 1 }]);
  const { before, after, search, exclusions } = trial;
  assert.deepEqual(cli('prefs-preview', temporary), { before, after, search, exclusions });
  assert.deepEqual(cli('profile').search, original.search);
  assert.deepEqual((await (await get()).json()).search, original.search);

  cli('prefs-save', {...temporary,versions:original.versions});
  const saved = await (await get()).json();
  assert.deepEqual(saved.search, round.search);
  const updated = await send('/api/profile', { preferences: { locations: ['深圳'] }, versions: saved.versions });
  assert.equal(updated.status, 200);
  const next = cli('profile');
  assert.deepEqual(next.preferences.locations, ['深圳']);
  assert.deepEqual(next.search, (await updated.json()).search);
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
  const partial=await (await send(path,{...mark,compact:true})).json();
  assert.deepEqual(Object.keys(partial),['favorite']);
  assert.equal(partial.favorite.id,item.id);
  assert.ok(partial.favorite.favoriteAt);
  assert.equal((await (await send(path,{...mark,compact:true,favorite:false})).json()).favorite.favoriteAt,null);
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
  assert.deepEqual(result.preferences.companies,[{ name:'某公司',mode:'blocked' }]);
  for (const [key,value] of Object.entries(prefs)) assert.deepEqual(readProfile(db).preferences[key],value);
  const companies = [
    { name:'某公司',mode:'blocked',reason:'declined' },
    { name:'新公司',mode:'blocked',reason:'interview_failed' },
  ];
  const updated = saveDashboardProfile(directory,{versions:result.versions,preferences:{companies}});
  assert.deepEqual(readProfile(db).preferences.companies,companies);
  saveDashboardProfile(directory,{versions:updated.versions,preferences:{companies:[{ ...companies[0],reason:'' }]}});
  assert.deepEqual(readProfile(db).preferences.companies,[{ name:'某公司',mode:'blocked' }]);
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

test('聊天目录仅同源读取，选中会话才取正文，标识、原链接和正文不会写进看板快照',async t=>{
  const {db,directory}=fixture(t);
  const secret='这段对话只应出现在该会话里';
  const meta={platform:'boss',account:'private-account',threadId:'private-thread',
    company:'测试公司',threadUrl:'https://example.com/private-link'};
  saveChat(db,{...meta,messages:[{id:'hidden-mid',direction:'outgoing',text:secret}]});
  saveChat(db,{...meta,account:'private-other',messages:[{id:'hidden-mid',direction:'incoming',text:'其他账号的内容'}]});
  const {get,origin}=await http(t,directory);
  const path='/api/profile/chats';
  assert.equal((await fetch(origin+path)).status,403);
  assert.equal((await get(path,{Origin:'https://example.com'})).status,403);
  const response=await get(path);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const summaries=await response.json();
  assert.equal(summaries.length,2);
  assert.equal(summaries.filter(s=>s.unlinkedReview).length,1);
  const thread=summaries.find(s=>s.outgoing===1);
  assert.equal(thread.company,meta.company);
  const hidden=/private-|hidden-mid/;
  for(const text of [JSON.stringify(summaries),JSON.stringify(readSnapshot(directory)),await (await get('/')).text()]){
    assert.doesNotMatch(text,hidden);
    assert.ok(!text.includes(secret));
  }
  assert.equal((await get(path+'?key=invalid')).status,404);
  const detail=await get(path+'?key='+thread.key);
  const messages=await detail.json();
  assert.deepEqual(messages.map(m=>m.text),[secret]);
  assert.doesNotMatch(JSON.stringify(messages),hidden);
});

test('招呼设置在网页和 Skill 间共享，切换类型后保留自定义模板，单次试写不改变偏好',async t=>{
  const {db,directory}=fixture(t);
  saveJobs(db,[listing]);
  const {get,post}=await http(t,directory);
  const {versions,greetingStyles,preferences}=await (await get()).json();
  assert.equal(preferences.greeting.style,'project');
  assert.deepEqual(greetingStyles.map(g=>g.id),['project','problem','industry','portfolio','custom']);
  const input={platform:'boss',jobId:'1',values:{项目:'知识库',成果:'能直接查询故障码'}};
  assert.match(greetingDraft(db,input).text,/知识库.*查询故障码/);
  const save=greeting=>post({versions,preferences:{greeting}});
  for (const greeting of [{style:'other'},{style:'custom',template:''},{style:'custom',template:'{昵称}'},
    {style:'custom',template:'x'.repeat(501)},{style:'custom',template:'x',send:true}]) {
    assert.equal((await save(greeting)).status,400);
  }
  const template='{公司}的{岗位}需要{需求}。我做过{项目}，{成果}。';
  assert.equal((await save({style:'custom',template})).status,200);
  assert.equal((await save({style:'portfolio'})).status,409);
  assert.deepEqual(greetingDraft(db,input).missing,['需求']);
  assert.equal(greetingDraft(db,input).text,null);
  const values={...input.values,公司:'冒名',需求:'现场检索'};
  assert.equal(greetingDraft(db,{...input,values}).text,'测试公司的开发需要现场检索。我做过知识库，能直接查询故障码。');
  assert.equal(greetingDraft(db,{...input,values,greeting:{style:'problem'}}).variant,'解决难题');
  assert.equal(readProfile(db).preferences.greeting.style,'custom');
  savePreferences(db,{greeting:{style:'industry'}});
  assert.deepEqual((await (await get()).json()).preferences.greeting,{style:'industry',template});
  assert.ok(!JSON.stringify(readSnapshot(directory)).includes(template));
});

test('网页改正文保留历史投递引用和附件，阻止误投旧附件并使匹配结果过期', t=>{
  const {db,directory}=fixture(t);
  const file=join(directory,'source.txt');
  writeFileSync(file,draft.content);
  const old=saveResume(db,directory,{...draft,file});
  saveJobs(db,[listing,{...listing,id:'2'}]);
  saveMatches(db,[{platform:'boss',id:'1',resumeId:old.id,level:'high',role:'开发',strengths:['试点'],reason:'已上线',advice:'优先'}]);
  const action=reserveAction(db,{...submit,resumeId:old.id,resumeMethod:'file'});
  finishAction(db,{id:action.id,actionUid:action.actionUid,status:'verified',evidence:'投递成功'});
  const update=saveDashboardProfile(directory,{resume:{...draft,id:old.id,content:'新的正文'}});
  assert.ok(update.resume.id !== old.id);
  assert.equal(update.resume.fileOutdated,true);
  assert.equal(readProfile(db).resumes.length,1);
  assert.equal(readProfile(db).resumes[0].content,'新的正文');
  assert.equal(JSON.parse(db.prepare('SELECT body FROM resumes WHERE id=?').get(old.id).body).content,draft.content);
  assert.equal(listJobs(db,null,{},['1'])[0].matchStale,true);
  assert.throws(()=>reserveAction(db,{...submit,jobId:'2',resumeId:update.resume.id,resumeMethod:'file'}),/更新附件/);
});

test('PDF 正文提取可预览，核对保存后可继续下载和投递原 PDF', async t => {
  const {db, directory} = fixture(t);
  const text = 'Delivered the knowledge base';
  const stream = 'BT /F1 12 Tf 36 760 Td (' + text + ') Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ];
  let document = '%PDF-1.4\n';
  const offsets = objects.map((entry, i) => {
    const offset = document.length;
    document += (i + 1) + ' 0 obj\n' + entry + '\nendobj\n';
    return offset;
  });
  const xref = document.length;
  document += 'xref\n0 6\n0000000000 65535 f \n' + offsets.map(offset => String(offset).padStart(10,'0') + ' 00000 n \n').join('');
  document += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  const file = join(directory,'source.pdf');
  writeFileSync(file,document);
  const original = saveResume(db,directory,{label:draft.label,facts:draft.facts,file});
  const {origin,get,post} = await http(t,directory);
  const url = '/api/profile/pdf-text?id=' + original.id;
  assert.equal((await fetch(origin + url)).status,403);
  const preview = await get(url);
  assert.equal(preview.status,200);
  assert.deepEqual(await preview.json(),{id:original.id,content:text,pageCount:1,unreadablePages:[]});
  assert.equal(readProfile(db).resumes[0].content,undefined);
  const update = await post({resume:{...draft,id:original.id,content:text,pdfDraft:true}});
  assert.equal(update.status,200);
  const {resume,history} = await update.json();
  assert.equal(resume.content,text);
  assert.equal(resume.fileOutdated,false);
  assert.notEqual(resume.id,original.id);
  assert.equal(history.length,2);
  assert.equal(await (await get('/api/profile/attachment?id=' + resume.id)).text(),document);
  assert.equal((await get(url)).status,409);
  assert.ok(!(await (await get('/api/dashboard')).text()).includes(text));
  saveJobs(db,[listing]);
  assert.ok(reserveAction(db,{...submit,resumeId:resume.id,resumeMethod:'file'}).id);
});

test('薪酬可单设上限或双边界，试算和网页保存遵守同一套范围与作息校验', async t => {
  const {db,directory}=fixture(t);
  const {get,post,send}=await http(t,directory);
  savePreferences(db,{platforms:['boss'],monthlyMinCny:0});
  saveJobs(db,[
    { ...listing, id:'low', monthlyMinCny:8000 },
    { ...listing, id:'inside', monthlyMinCny:12000 },
    { ...listing, id:'bound', monthlyMinCny:20000 },
    { ...listing, id:'high', monthlyMinCny:22000 },
    { ...listing, id:'undisclosed', monthlyMinCny:null },
  ]);
  const preview = await (await send('/api/profile/preview',{preferences:{monthlyMaxCny:20000}})).json();
  assert.deepEqual(preview.after,{total:5,eligible:3,review:1,excluded:1,untracked:3,reviewAllowed:0,reviewAllowedUntracked:0});
  assert.equal(readProfile(db).preferences.monthlyMaxCny,null);

  const {versions,workScheduleLabels} = await (await get()).json();
  assert.equal(Object.keys(workScheduleLabels).length,5);
  assert.equal((await post({versions,preferences:{monthlyMaxCny:0}})).status,400);
  assert.equal((await post({versions,preferences:{monthlyMinCny:21000,monthlyMaxCny:20000}})).status,400);
  assert.equal((await post({versions,preferences:{schedule:{accepted:['single_day'],preferred:'double_weekend'}}})).status,400);

  const saved = await post({versions,preferences:{monthlyMinCny:10000,monthlyMaxCny:20000}});
  assert.equal(saved.status,200);
  const profile = await saved.json();
  assert.equal(profile.preferences.monthlyMaxCny,20000);
  const updated = await (await send('/api/profile/preview',{preferences:{}})).json();
  assert.deepEqual(updated.after,{total:5,eligible:2,review:1,excluded:2,untracked:2,reviewAllowed:0,reviewAllowedUntracked:0});
  assert.ok(updated.jobs.find(job=>job.id==='high').reasons.includes('岗位月薪起点超出上限'));
  assert.equal(savePreferences(db,{monthlyMinCny:0}).monthlyMaxCny,null);
});

test('公司规模可多选非连续区间，网页保存、试算及 Skill 使用同一规则', async t => {
  const {db,directory}=fixture(t);
  const {get,post,send}=await http(t,directory);
  savePreferences(db,{platforms:['boss']});
  saveJobs(db,[
    {...listing,id:'small',companySize:{minEmployees:0,maxEmployees:20}},
    {...listing,id:'gap',companySize:{minEmployees:50,maxEmployees:99}},
    {...listing,id:'medium',companySize:{minEmployees:100,maxEmployees:499}},
    {...listing,id:'partial',companySize:{minEmployees:50,maxEmployees:150}},
    {...listing,id:'large',companySize:{minEmployees:10000}},
    {...listing,id:'unknown',companySize:null},
  ]);
  const before=await (await get()).json();
  assert.deepEqual(before.companySizeBands.map(band=>band.id),['0-20','20-99','100-499','500-999','1000-9999','10000+']);
  const preferences={companySize:{mode:'require',bands:['100-499','0-20','0-20']},allowReviewCategories:['公司条件']};
  const preview=await (await send('/api/profile/preview',{preferences})).json();
  assert.deepEqual(Object.fromEntries(preview.jobs.map(job=>[job.id,job.status])),{
    small:'eligible',gap:'excluded',medium:'eligible',partial:'review',large:'excluded',unknown:'review',
  });
  assert.equal(preview.after.reviewAllowed,1);
  assert.equal(preview.after.reviewAllowedUntracked,1);
  assert.equal((await post({versions:before.versions,preferences})).status,200);
  assert.deepEqual(readProfile(db).preferences.companySize,{mode:'require',bands:['0-20','100-499']});
  const saved = listJobs(db,null,{},[]);
  assert.equal(saved.find(job=>job.id==='partial').applicationCheck.allowed,false);
  assert.equal(saved.find(job=>job.id==='unknown').applicationCheck.allowed,true);
  assert.equal(listJobs(db,null,{companySize:{mode:'prefer',bands:['100-499']}},['partial'])[0].screen.status,'eligible');
  const adjacent=listJobs(db,null,{companySize:{mode:'require',bands:['20-99','100-499']}},[]);
  assert.equal(adjacent.find(job=>job.id==='partial').screen.companySizeFit,'match');
  assert.equal(listJobs(db,null,{companySize:{mode:'prefer',bands:['10000+']}},[]).find(job=>job.id==='gap').screen.status,'eligible');
  assert.equal(listJobs(db,null,{companySize:{mode:'any'}},[]).find(job=>job.id==='unknown').screen.status,'eligible');
  assert.equal((await send('/api/profile/preview',{preferences:{companySize:{mode:'require',bands:['invalid']}}})).status,400);
});
