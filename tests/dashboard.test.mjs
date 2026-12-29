import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { documentData, documentFrom, editorState, insertSection, pageBreak, setKind } from '../dashboard/resume-document.mjs';
import { createDashboardServer } from '../dashboard/serve.mjs';
import { automationRequest } from '../dashboard/automation-service.mjs';
import { slots } from '../.agents/skills/jobtrail/scripts/scheduler/clock.mjs';
import { readDashboardProfile } from '../dashboard/profile-service.mjs';
import { readSnapshot } from '../dashboard/snapshot.mjs';
import { doctor } from '../.agents/skills/jobtrail/scripts/doctor.mjs';
import { loginStatus, platforms } from '../.agents/skills/jobtrail/scripts/platforms.mjs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

const read = name => readFileSync(new URL('../dashboard/' + name, import.meta.url), 'utf8');
const require = createRequire(new URL('../dashboard/package.json', import.meta.url));
const { createSSRApp } = require('vue');
const { renderToString } = require('vue/server-renderer');
const { compile } = require('@vue/compiler-dom');
const source = read('index.template.html');
const root = source.slice(source.indexOf('<div id="app"'),source.indexOf('<script type="application/json"'));
const emptyDir = join(tmpdir(),randomUUID());

function loadBoard(snapshot, hash = '', fetch) {
  let component;
  const window = { scrollTo() {} };
  const document = { getElementById: () => ({ textContent: JSON.stringify(snapshot) }) };
  const Vue = { createApp(app) { component = app; return { component() { return this; }, mount() {} }; } };
  const location = { protocol:'http:', hash };
  const history = { replaceState(_state,_title,url) { location.hash = url.startsWith('#') ? url : ''; } };
  const context = { window, document, Vue, location, history, fetch };
  runInNewContext(read('chats.js'), context);
  runInNewContext(read('selection.js'), context);
  runInNewContext(read('nearby.js'), context);
  runInNewContext(read('profile.js'), context);
  runInNewContext(read('resume.js'), context);
  runInNewContext(read('interviews.js'), context);
  runInNewContext(read('activity.js'), context);
  runInNewContext(read('automation.js'), context);
  runInNewContext(read('board.js'), context);
  return { component, window, location, document };
}

export async function renderView(snapshot, view, overrides = {}) {
  const { component, window } = loadBoard(snapshot);
  const app = createSSRApp({ ...component, template:root, data:()=>({...component.data(),view,...overrides}) });
  app.component('nearby-panel', window.JobTrailNearby);
  app.component('profile-panel', window.JobTrailProfile);
  app.component('automation-panel', window.JobTrailAutomation);
  app.component('activity-panel', window.JobTrailActivity);
  app.component('resume-editor', window.JobTrailResume);
  app.component('interview-panel', window.JobTrailInterviews);
  app.component('job-list', window.JobTrailSelection);
  app.component('chat-panel', window.JobTrailChats);
  return renderToString(app);
}

test('看板自动检查数据版本，隐藏时停查，未变化时不替换，失败后恢复且不覆盖新保存',async()=>{
  const snapshot={dataRevision:'a',summary:{day:'2026-12-31'}};
  const calls=[];
  let next;
  const {component,document}=loadBoard(snapshot,'',path=>{calls.push(path);return next();});
  const ctx={...component.data(),...component.methods,lastPlanCheck:Date.now(),loadAutomation(){},$refs:{}};
  const original=ctx.snapshot;
  document.hidden=true;
  await ctx.pollDashboard();
  assert.equal(calls.length,0);
  document.hidden=false;
  next=()=>({ok:true,status:204});
  await ctx.pollDashboard({type:'visibilitychange'});
  assert.equal(calls[0],'./api/dashboard?since=a&day=2026-12-31');
  assert.equal(ctx.snapshot,original);
  next=()=>{throw Error('offline');};
  await ctx.pollDashboard();
  assert.match(ctx.loadError,/自动重试/);
  assert.equal(ctx.snapshot,original);
  let refreshed=0;
  ctx.$refs.profile={syncSaved(){refreshed++;}};
  const changed={...snapshot,dataRevision:'b'};
  next=()=>({ok:true,status:200,json:()=>changed});
  await ctx.pollDashboard();
  assert.equal(ctx.loadError,'');
  assert.equal(ctx.snapshot,changed);
  assert.equal(refreshed,1);
  let finish;
  next=()=>new Promise(resolve=>{finish=resolve;});
  const pending=ctx.pollDashboard();
  await ctx.pollDashboard();
  assert.equal(calls.length,4);
  ctx.snapshot={...snapshot,dataRevision:'c'};
  finish({ok:true,status:200,json:()=>changed});
  await pending;
  assert.equal(ctx.snapshot.dataRevision,'c');
  ctx.connected=false;
  await ctx.pollDashboard();
  assert.equal(calls.length,4);
});

test('跟进在同一天到期时，即使版本没变也会重新获取计算结果', async()=>{
  const initial={dataRevision:'same',summary:{day:'2026-12-31',followupReady:0},refreshAt:'2000-01-01T07:30:00Z'};
  const updated={...initial,summary:{...initial.summary,followupReady:1},refreshAt:null};
  const calls=[];
  const {component}=loadBoard(initial,'',async path=>{
    calls.push(path);
    return path.includes('?') ? {ok:true,status:204} : {ok:true,status:200,json:async()=>updated};
  });
  const ctx={...component.data(),...component.methods,loadAutomation(){},$refs:{}};
  await ctx.pollDashboard();
  assert.equal(ctx.snapshot.summary.followupReady,1);
  await ctx.pollDashboard();
  assert.deepEqual(calls,['./api/dashboard','./api/dashboard?since=same&day=2026-12-31']);
});

test('后台读取期间开始编辑时保留草稿，未编辑时更新简历、偏好和已打开的会话',async()=>{
  let finish;
  const {window}=loadBoard({},'',()=>new Promise(resolve=>{finish=data=>resolve({ok:true,json:()=>data});}));
  const source={versions:{roles:'old'},resume:{id:'old'}};
  const latest={versions:{roles:'new'},resume:{id:'new'}};
  const prefs={source,schedulePreview(){},fill(p){this.source=p;}};
  const syncing=window.JobTrailProfile.methods.syncSaved.call(prefs);
  prefs.dirty=true;
  finish(latest);
  await syncing;
  assert.equal(prefs.source,source);
  assert.equal(prefs.externalUpdate,true);
  prefs.dirty=false;
  const clean=window.JobTrailProfile.methods.syncSaved.call(prefs);
  finish(latest);
  await clean;
  assert.equal(prefs.source,latest);
  const cv={source,fill(p){this.source=p;}};
  const reading=window.JobTrailResume.methods.syncSaved.call(cv);
  cv.resumeChanged=true;
  finish(latest);
  await reading;
  assert.equal(cv.source,source);
  assert.equal(cv.externalUpdate,true);
  cv.resumeChanged=false;
  const reload=window.JobTrailResume.methods.syncSaved.call(cv);
  finish(latest);
  await reload;
  assert.equal(cv.source,latest);
  const chat=loadBoard({},'',async path=>({ok:true,json:()=>path.includes('?')?[{text:'新消息'}]:[{key:'t'}]}));
  const open={active:{key:'t'},$refs:{dialog:{open:true}},query:'模拟',seq:1};
  await chat.window.JobTrailChats.methods.syncSaved.call(open);
  assert.equal(open.messages[0].text,'新消息');
  assert.equal(open.query,'模拟');
});

test('看板收藏局部更新正确的平台，暂停外发独立保存，取消恢复不发送请求',async()=>{
  const job={platform:'boss',id:'same',company:'模拟企业'};
  const snapshot={summary:{favorites:0},workplaceJobs:[{...job,platform:'liepin'},job]};
  const {component,window}=loadBoard(snapshot,'',async(path,options)=>{
    assert.equal(path,'./api/listing');
    assert.ok(JSON.parse(options.body).compact);
    return {ok:true,json:async()=>({favorite:{...job,favoriteAt:'now'}})};
  });
  const ctx={...component.data(),...component.methods};
  await ctx.changeListing(job,'favorite');
  assert.equal(ctx.snapshot.workplaceJobs[0].favoriteAt,undefined);
  assert.equal(ctx.snapshot.workplaceJobs[1].favoriteAt,'now');
  assert.equal(ctx.snapshot.summary.favorites,1);
  ctx.automation={outbound:{paused:false,revision:null}};
  let calls=0;
  window.JobTrailProfileRequest=async(input,path)=>{
    assert.equal(path,'/automation');
    assert.equal(input.setOutbound.paused,true);
    calls++;
    return {outbound:{paused:true,revision:'v1'}};
  };
  await ctx.toggleOutbound();
  assert.ok(ctx.automation.outbound.paused);
  window.confirm=()=>false;
  await ctx.toggleOutbound();
  assert.equal(calls,1);
});

test('全新安装时不写数据库，doctor 本机模式列出四个平台', async () => {
  const result = await doctor(emptyDir,[],true);
  assert.equal(result.database.status,'missing');
  assert.equal(result.platforms.length,4);
  assert.ok(result.platforms.every(platform=>platform.login==='not_checked'));
  assert.equal((await doctor(emptyDir,['zhaopin'],true)).platforms.length,1);
});

test('自动求职可直达，默认不发送，今天展示去重后的异常提示',async()=>{
  const snapshot = readSnapshot(emptyDir);
  const automation = automationRequest(emptyDir);
  assert.equal(loadBoard(snapshot,'#automation').component.data().view,'automation');
  assert.match(await renderView({},'automation',{automation}),/保存并开启/);
  const html = await renderView(snapshot,'automation',{automation});
  assert.match(html,/暂停所有外发/);
  automation.outbound.paused=true;
  assert.match(await renderView(snapshot,'progress',{automation,connected:true}),/所有外发已暂停.*恢复外发/s);
  automation.outbound.paused=false;
  assert.match(html,/最近运行.*首次运行后.*运行日志.*AI 判断摘要/s);
  assert.doesNotMatch(html,/选择运行记录|class="activity-panel"/);
  assert.match(html,/aria-labelledby="allowed-hours auto-start-label".*检查间隔.*min="15"/s);
  assert.match(html,/查看访问限制与今日用量/);
  assert.match(html,/计划设置.*最近运行.*操作间隔/s);
  assert.match(html,/基本设置.*只看机会.*半自动.*全自动.*自定义.*定时任务.*计划预览/s);
  assert.match(html,/操作间隔/);
  assert.match(html,/保存间隔/);
  assert.match(html,/同平台页面间隔（秒）.*切换平台间隔（秒）.*同平台发送间隔（秒）.*随机加时上限（秒）/s);
  assert.match(html,/同平台页面 6–8 秒 · 切换平台 2–4 秒 · 同平台发送 30–32 秒/);
  assert.equal(automation.config.progress.interval,60);
  assert.deepEqual(automation.config.activeHours,{start:'08:00',end:'22:00'});
  assert.match(html,/自动求职.*找岗时间.*自动回复 HR.*只同步和保存.*保存并开启/s);
  assert.match(html,/Codex CLI.*重新检查.*仅保存.*保存并开启/s);
  assert.match(await renderView(snapshot,'automation',{connected:false}),/打开本机看板/);
  automation.config.enabled=true;
  automation.config.jobs.apply=true;
  automation.applicationLimits=[{platform:automation.config.platforms[0],name:'测试平台',summary:'上海 · 开发 · 该账号每天最多 3 次'}];
  const limits=await renderView(snapshot,'automation',{automation});
  assert.equal(automation.config.jobs.limit,null);
  assert.match(limits,/每天投递上限.*placeholder="不限".*留空不限/s);
  assert.doesNotMatch(limits,/共用每日发送额度|今日访问已达上限/);
  assert.match(limits,/测试平台.*账号授权限制.*该账号每天最多 3 次/s);
  assert.match(await renderView(snapshot,'automation',{automation}),/暂停只影响这份计划.*求职偏好.*关闭手动搜岗直投.*停用其他求职外发任务.*撤销单独授予/s);
  automation.issues=['messages','interviews'].map(scope=>({platform:'boss',scope,reason:'请重新登录'}));
  assert.equal((await renderView(snapshot,'progress',{automation})).split('请重新登录').length,2);
});

test('待核实外发单独提示，不显示平台恢复按钮或隐藏同步问题',async()=>{
  const automation=automationRequest(emptyDir);
  automation.sites=[{platform:'boss',rounds:48,pages:600,sends:300,pendingAttempts:3,outboundBlocked:true}];
  automation.issues=[{platform:'boss',scope:'messages',reason:'未完整同步会话'}];
  const html=await renderView(readSnapshot(emptyDir),'automation',{automation});
  assert.match(html,/3 笔外发结果待核实.*未完整同步会话/s);
  assert.match(html,/<td>48<\/td><td>600<\/td><td>300<\/td>/);
  assert.doesNotMatch(html,/已处理，恢复此平台/);
});

test('登录状态可单独复查，保留尚未提交的计划草稿',async()=>{
  const {window}=loadBoard({});
  const panel=window.JobTrailAutomation;
  const state={...panel.data(),form:{mode:'review'}};
  let loggedIn=false;
  window.JobTrailProfileRequest=async(data,path)=>{
    assert.equal(data,null);
    assert.equal(path,'/automation/codex');
    return {status:loggedIn?'ready':'signed_out'};
  };
  await panel.methods.checkLogin.call(state);
  assert.equal(state.login.status,'signed_out');
  assert.equal(panel.computed.loginReady.call(state),false);
  loggedIn=true;
  await panel.methods.checkLogin.call(state);
  assert.equal(panel.computed.loginReady.call(state),true);
  window.JobTrailProfileRequest=async()=>{throw new Error('offline');};
  await panel.methods.checkLogin.call(state);
  assert.equal(state.login.status,'unknown');
  assert.equal(panel.computed.loginReady.call(state),false);
  assert.equal(state.form.mode,'review');
});

test('计划预览按开始和结束分钟计算执行次数，明确展示本次启用的发送范围',async()=>{
  const snapshot=readSnapshot(emptyDir);
  const info=automationRequest(emptyDir);
  const {config}=info;
  const component=loadBoard(snapshot).window.JobTrailAutomation;
  config.jobs.enabled=false;
  config.mode='custom';
  Object.assign(config.progress,{start:'20:20',end:'21:00',interval:60,reply:true,followup:true});
  const state={form:config,info};
  assert.equal(component.computed.progressCount.call(state),1);
  const html=await renderView(snapshot,'automation',{automation:info});
  assert.match(html,/aria-label="自定义"[^>]*checked/);
  assert.match(html,/此时段只检查一次/);
  assert.match(html,/每天.*20:20 · 1 次/s);
  assert.deepEqual([...component.computed.send.call(state)],['回复 HR','跟进未回复的 HR']);
  const day=new Date(2027,1,1);
  for(const [start,end,interval] of [['09:00','21:00',60],['10:00','10:00',15],['09:35','11:05',30],['09:35','11:04',30]]){
    Object.assign(config.progress,{start,end,interval});
    assert.equal(component.computed.progressCount.call(state),slots(config,day).length);
  }
  config.progress.interval=0;
  assert.match(component.computed.planProblem.call(state),/检查间隔/);
  config.progress.interval=30;
  config.progress.enabled=false;
  assert.match(component.computed.planProblem.call(state),/开启一项/);
  config.jobs.enabled=true;
  config.jobs.times=['07:00'];
  assert.match(component.computed.planProblem.call(state),/找岗时间/);
});

test('自动求职页面切换保留编辑内容，查看日志不改变计划和发送授权',()=>{
  const info=automationRequest(emptyDir);
  const component=loadBoard({}).window.JobTrailAutomation;
  const state={...component.data(),info,latest:{id:'prior'}};
  component.methods.reset.call(state,info);
  assert.equal(state.pane,'plan');
  component.methods.chooseMode.call(state,'auto');
  state.form.jobs.greet=true;
  component.methods.chooseMode.call(state,'custom');
  state.form.progress.followup=false;
  component.methods.customize.call(state);
  const original=JSON.stringify(state.form);
  component.methods.showHistory.call(state);
  assert.equal(state.pane,'runs');
  assert.equal(state.openRunId,'prior');
  assert.equal(JSON.stringify(state.form),original);
  assert.equal(state.form.mode,'custom');
  assert.equal(state.form.jobs.greet,true);
  assert.equal(info.config.jobs.apply,false);
  assert.equal(info.config.enabled,false);
  component.methods.chooseMode.call(state,'review');
  assert.deepEqual([...component.computed.send.call(state)],[]);
  assert.equal(state.form.jobs.greet,false);
});

test('最近运行只自动展开新运行的任务，回看历史或主动收起后刷新不抢焦点',async()=>{
  const snapshot=readSnapshot(emptyDir);
  const info=automationRequest(emptyDir);
  const run=(id,status='complete')=>({id,status,startedAt:'2026-12-20T09:00:00Z',tasks:['progress']});
  info.runs=[run('active','running'),run('prior'),run('earlier'),run('old')];
  const html=await renderView(snapshot,'automation',{automation:info});
  assert.match(html,/查看全部 4 次/);
  assert.match(html,/aria-expanded="true" aria-controls="run-active"/);
  assert.match(html,/aria-expanded="false" aria-controls="run-prior"/);
  assert.doesNotMatch(html,/选择运行记录|aria-controls="run-old"/);
  assert.equal(html.match(/class="activity-panel"/g)?.length,1);
  const component=loadBoard(snapshot).window.JobTrailAutomation;
  const state={...component.data(),info,dirty:false,stale:false};
  const refresh=component.watch.info.handler.bind(state);
  refresh(info);
  assert.equal(state.openRunId,'active');
  state.openRunId=null;
  refresh({...info},info);
  assert.equal(state.openRunId,null);
  state.openRunId='earlier';
  state.info={...info,runs:[run('next','running'),run('active'),...info.runs.slice(1)]};
  refresh(state.info,info);
  assert.equal(state.openRunId,'earlier');
  assert.equal(state.showAllRuns,true);
  component.methods.toggleRunList.call(state);
  assert.equal(state.openRunId,null);
  assert.equal(state.showAllRuns,false);
});

test('展开历史日志始终按运行 ID 查询，收起后到达的响应不会混入其他任务',async()=>{
  const window={};
  const paths=[];
  let respond;
  window.JobTrailProfileRequest=(_body,path)=>{
    paths.push(path);
    return new Promise(resolve=>{respond=resolve;});
  };
  runInNewContext(read('activity.js'),{window,document:{hidden:false},URLSearchParams,clearTimeout,setTimeout:assert.fail});
  const panel=window.JobTrailActivity;
  const vm={...panel.data(),run:{id:'history',status:'complete'},generation:0,$emit:assert.fail};
  for (const [key,method] of Object.entries(panel.methods)) vm[key]=method.bind(vm);
  for (const [key,get] of Object.entries(panel.computed)) Object.defineProperty(vm,key,{get:get.bind(vm)});
  const response=(runId,seq)=>({runId,status:'complete',limit:200,events:[{seq,kind:'ai'}]});
  const first=vm.load();
  const old=respond;
  vm.cancel();
  vm.run={id:'different',status:'complete'};
  const second=vm.load();
  respond(response('different',4));
  await second;
  old(response('history',10));
  await first;
  assert.equal(vm.runId,'different');
  assert.equal(vm.rows.length,1);
  assert.equal(vm.rows[0].seq,4);
  vm.visibility();
  assert.deepEqual(paths,['/automation/activity?after=0&run=history','/automation/activity?after=0&run=different']);
});

test('猎聘登录检查以受保护个人中心和页面内容为准，识别登录及安全验证',()=>{
  function classify(url,body,controls=[],title='猎聘'){
    const document={title,body:{innerText:body},querySelectorAll(selector){
      if(selector.startsWith('h1')) return [];
      return controls.map(innerText=>({innerText,getClientRects:()=>[{}]}));
    }};
    return runInNewContext('('+loginStatus.toString()+')(rules)',{rules:platforms.liepin,document,location:new URL(url)});
  }
  assert.equal(platforms.liepin.probe,'https://c.liepin.com/');
  assert.equal(classify(platforms.liepin.probe,'简历 我的投递 简历隐私',['简历'],'我的首页_猎聘'),'signed_in');
  assert.equal(classify('https://www.liepin.com/','简历 我的投递 简历隐私',['登录']),'needs_login');
  assert.equal(classify('https://www.liepin.com/','简历 我的投递 简历隐私'),null);
  assert.equal(classify('https://c.liepin.com/login','请输入手机号和验证码登录'),'needs_login');
  assert.equal(classify('https://safe.liepin.com/',''),'blocked');
  assert.equal(classify(platforms.liepin.probe,'简历'),null);
});

test('Vue 模板可编译，空库的各个视图可渲染', async () => {
  compile(root);
  const window = {};
  for (const script of ['nearby.js', 'profile.js', 'resume.js', 'chats.js', 'selection.js', 'interviews.js']) runInNewContext(read(script), { window });
  for (const panel of [window.JobTrailNearby, window.JobTrailProfile, window.JobTrailResume, window.JobTrailChats, window.JobTrailSelection, window.JobTrailInterviews]) {
    assert.doesNotThrow(()=>new Function("Vue",compile(panel.template).code));
  }
  const snapshot = readSnapshot(emptyDir);
  const welcome = await renderView(snapshot,'progress');
  assert.ok(welcome.includes('添加简历') && welcome.includes('设置偏好') && welcome.includes('回到对话找岗位'));
  assert.doesNotMatch(welcome,/暂无进展/);
  assert.match(await renderView(snapshot,'progress',{connected:false}),/离线快照/);
  assert.match(await renderView(snapshot,'records',{connected:false}),/当前筛选没有记录/);
  assert.match(await renderView(snapshot,'interviews'),/添加面试记录.*还没有面试记录/s);
  assert.match(await renderView(snapshot,'jobs'),/还没有收录岗位/);
  assert.match(await renderView(snapshot,'resume'),/我的简历.*导出 PDF/s);
  assert.match(await renderView(snapshot,'preferences'),/求职偏好/);
  assert.doesNotMatch(await renderView(snapshot,'preferences'),/导出 PDF|简历正文/);
  for(const [hash,target] of Object.entries({'#profile':'resume','#resume':'resume','#preferences':'preferences','#preferences-overview':'preferences','#preferences-edit':'preferences','#greetings':'preferences','#companies':'preferences'})){
    assert.equal(loadBoard(snapshot,hash).component.data().view,target);
  }
  assert.match(await renderView(snapshot,'analysis'),/已核实样本回复率/);
  assert.doesNotMatch(await renderView(snapshot,'analysis'),/招呼文案/);
  assert.match(await renderView(snapshot,'nearby'),/暂无工作地点|当前筛选没有工作地点/);
});

test('求职偏好首页先展示完整总览，分组编辑与未明条件规则均有入口',async()=>{
  const snapshot=readSnapshot(emptyDir);
  const {window}=loadBoard(snapshot,'#preferences');
  const panel=window.JobTrailProfile;
  const source=readDashboardProfile(emptyDir);
  source.preferences={...source.preferences,roles:['示例岗位'],locations:['示例城市'],allowReviewCategories:['作息','公司条件'],
    monthlyMinCny:10000,companySize:{mode:'require',bands:['100-499']},required:['示例必须条件']};
  function render(overviewMode){
    const app=createSSRApp({...panel,data(){
      const state={...panel.data(),source,overviewMode};
      panel.methods.fillPreferences.call(state,source.preferences);
      return state;
    }},{active:true,connected:true,platforms:{boss:'BOSS直聘'},jobs:[]});
    app.component('job-list',window.JobTrailSelection);
    return renderToString(app);
  }
  assert.equal(panel.data().overviewMode,true);
  const overview=await render(true);
  assert.equal((overview.match(/class="panel preference-overview-card"/g)||[]).length,4);
  assert.match(overview,/修改岗位与待遇/);
  assert.match(overview,/修改公司与筛选/);
  assert.match(overview,/作息、公司条件不明确可投/);
  assert.match(overview,/公司人数范围仅部分符合时仍须先核实/);
  assert.match(overview,/修改条件不明确时的投递规则/);
  assert.match(overview,/示例必须条件/);
  assert.match(overview,/class="profile-layout"[^>]*style="display:none;/);
  const editor=await render(false);
  assert.doesNotMatch(editor,/class="panel preference-overview-card"/);
  assert.match(editor,/查看总览/);
  assert.match(editor,/保存偏好/);
  assert.match(editor,/本地岗位初筛/);
  assert.match(editor,/岗位月薪下限须在所设范围内，含边界/);
  assert.match(editor,/仅部分重合时，列为待核实，不直接投递/);
  assert.match(editor,/即使勾选「公司条件」.*仍须先核实/);
});

test('今天用一张平台总览显示找岗和实际投递，合并待处理数量', async () => {
  const snapshot = readSnapshot(emptyDir);
  snapshot.dailyReport.searchRounds = 1;
  snapshot.dailyReport.applyRounds = 1;
  Object.assign(snapshot.dailyReport.search.total, { found:7,duplicates:2,unique:5,
    final:{matched:2,review:1,excluded:2,unassessed:0},reviewCategories:[{label:'作息',count:1},{label:'薪资',count:1}] });
  Object.assign(snapshot.dailyReport.apply.total, { planned:8,applied:1,sent:1,contactOnly:1,pending:1,failed:2,unprocessed:3,planRecorded:true });
  snapshot.dailyReport.search.platforms = [{ platform:'boss', name:'BOSS直聘', ...snapshot.dailyReport.search.total }];
  snapshot.dailyReport.apply.platforms = [{ platform:'51job', name:'前程无忧', ...snapshot.dailyReport.apply.total }];
  const overview = loadBoard(snapshot).component.computed.dailyOverview.call({ snapshot, platforms:{boss:'BOSS直聘','51job':'前程无忧'} });
  assert.equal(overview.rows.find(row=>row.platform==='boss').found,7);
  assert.equal(overview.rows.find(row=>row.platform==='boss').matched,2);
  assert.equal(overview.rows.find(row=>row.platform==='boss').review,1);
  assert.equal(overview.multipleReviewReasons,true);
  assert.equal(overview.rows.find(row=>row.platform==='boss').excluded,2);
  assert.equal(overview.rows.find(row=>row.platform==='51job').sent,1);
  assert.equal(overview.rows.find(row=>row.platform==='51job').pending,6);
  assert.equal(overview.rows.at(-1).contactOnly,1);
  const rendered = await renderView(snapshot,'progress');
  assert.match(rendered,/<details[^>]*aria-label="今日求职统计"[^>]* open[^>]*>/);
  assert.match(rendered,/去重后共 5 个岗位/);
  const automation = automationRequest(emptyDir);
  automation.config.enabled = true;
  const scheduled = await renderView(snapshot,'progress',{automation});
  assert.match(scheduled,/查看各平台明细/);
  assert.doesNotMatch(scheduled,/<details[^>]*aria-label="今日求职统计"[^>]* open[^>]*>/);
  assert.equal((rendered.match(/aria-label="各平台今日求职统计"/g)||[]).length,1);
  assert.match(rendered,/— 表示该项今日暂无统计记录/);
  assert.match(rendered,/符合条件/);
  assert.match(rendered,/已发简历/);
  assert.match(rendered,/aria-label="查看BOSS直聘今日岗位"/);
  assert.match(rendered,/aria-label="BOSS直聘今日已排除岗位"/);
  assert.match(rendered,/aria-label="查看今日作息待核实岗位"/);
  assert.match(rendered,/aria-label="查看今日薪资待核实岗位"/);
  assert.match(rendered,/部分岗位有多个待核实原因/);
  assert.doesNotMatch(rendered,/data-label="(?:去重后|未发简历|尚未评估)"|重复 2|未评估 0/);
  assert.doesNotMatch(rendered,/计划投递|其他今日记录|此前已处理|今日找岗统计|今日投递统计|开始找工作/);
  const incomplete = {matched:2,review:1,excluded:1,unassessed:1};
  snapshot.dailyReport.search.total.final = incomplete;
  snapshot.dailyReport.search.platforms[0].final = incomplete;
  const withPending = await renderView(snapshot,'progress');
  assert.match(withPending,/aria-label="BOSS直聘今日尚未评估岗位"[^>]*>未评估 1/);
  const withHandled = {matched:1,review:1,excluded:1,already:1,unassessed:1};
  snapshot.dailyReport.search.total.final = withHandled;
  snapshot.dailyReport.search.platforms[0].final = withHandled;
  assert.match(await renderView(snapshot,'progress'),/aria-label="BOSS直聘今日此前已处理岗位"[^>]*>此前已处理 1/);
  const empty = readSnapshot(emptyDir);
  empty.savedJobs = 1;
  const emptyToday = await renderView(empty,'progress');
  assert.match(emptyToday,/完成一轮找岗或投递后/);
  assert.match(emptyToday,/aria-label="各平台今日求职统计"/);
  Object.assign(empty.dailyReport.apply.total,{applied:1,sent:1,outsidePlan:1,planRecorded:false});
  empty.dailyReport.apply.platforms=[{platform:'51job',name:'前程无忧',...empty.dailyReport.apply.total}];
  const historical = await renderView(empty,'progress');
  assert.match(historical,/<td data-label="已发简历" class="important"><button[^>]+>1<\/button><\/td>/);
  assert.doesNotMatch(historical,/完成一轮找岗或投递后|计划投递|其他今日记录/);
});

test('首页按平台和结果下钻，找岗位按搜岗日期保留历史筛选结论及未投递原因', async () => {
  const snapshot = readSnapshot(emptyDir);
  const today = snapshot.summary.day;
  const yesterday = new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
  const base = { platform:'boss', company:'示例公司', city:'东莞', inScope:true, eligible:true, status:'eligible', salary:'12K', tracked:false, places:[] };
  snapshot.workplaceJobs = [
    { ...base, id:'old', title:'昨日旧记录工程师', searchHistory:[{date:yesterday,record:'added',initial:'eligible',status:'matched',reason:'符合'}] },
    { ...base, id:'today', title:'本日排除的岗位', searchHistory:[{date:today,record:'existing',initial:'eligible',status:'excluded',reason:'岗位以MES开发为主'}] },
    { ...base, id:'selected', title:'本日符合的岗位', searchHistory:[{date:today,record:'added',initial:'eligible',status:'matched',reason:'具备RAG交付经验'}] },
    { ...base, id:'handled', title:'此前沟通过的岗位', searchHistory:[{date:today,record:'existing',initial:'already',status:'already',reason:'本地已有主动开聊记录'}] },
    { ...base, id:'review-both', title:'作息和薪资未确认的岗位', searchHistory:[{date:today,record:'added',initial:'review',status:'review',reason:'作息待核实',screenReasons:['作息待核实','薪资待核实'],reviewCategories:['作息','薪资']}] },
    { ...base, id:'review-salary', title:'仅薪资未确认的岗位', searchHistory:[{date:today,record:'added',initial:'review',status:'review',reason:'薪资待核实',reviewCategories:['薪资']}] },
    { ...base, id:'review-location', title:'仅地点未确认的岗位', searchHistory:[{date:today,record:'added',initial:'review',status:'review',reason:'地点待核实',reviewCategories:['地点与距离']}] },
    { ...base, id:'applied', title:'本日投递的旧岗位', applicationHistory:[{date:today,status:'applied'}] },
    { ...base, platform:'51job', id:'other', title:'其他平台岗位', searchHistory:[{date:today,record:'added',initial:'eligible',status:'excluded',reason:'薪资不足'}] },
  ];
  snapshot.savedJobs = snapshot.workplaceJobs.length;
  const { component } = loadBoard(snapshot);
  const context = { snapshot, chooseView(view, scope) { this.view=view; this.jobScope=scope; } };
  component.methods.openDailyJobs.call(context,'boss','excluded');
  assert.equal(context.view,'catalog');
  assert.equal(context.jobScope,'excluded');
  assert.equal(context.jobContext.platform,'boss');
  assert.equal(context.jobContext.dateFrom,today);
  const html = await renderView(snapshot,'jobs',{jobScope:context.jobScope,jobContext:context.jobContext});
  assert.match(html,/本日排除的岗位/);
  assert.match(html,/岗位以MES开发为主/);
  assert.match(html,/再次搜到/);
  assert.match(html,/筛选排除/);
  assert.doesNotMatch(html,/本日符合的岗位|其他平台岗位|昨日旧记录工程师/);
  const matched = await renderView(snapshot,'jobs',{jobScope:'matched',jobContext:{platform:'boss',dateFrom:today,dateTo:today}});
  assert.match(matched,/本日符合的岗位.*尚未选择投递/s);
  assert.doesNotMatch(matched,/本日排除的岗位|此前沟通过的岗位/);
  component.methods.openDailyJobs.call(context,'boss','already');
  const handled = await renderView(snapshot,'jobs',{jobScope:context.jobScope,jobContext:context.jobContext});
  assert.match(handled,/此前沟通过的岗位.*此前已处理.*本地已有主动开聊记录/s);
  assert.doesNotMatch(handled,/本日符合的岗位|本日排除的岗位|登记已投/);
  component.methods.openDailyJobs.call(context,'boss','review','search','','薪资');
  const review = await renderView(snapshot,'jobs',{jobScope:context.jobScope,jobContext:context.jobContext});
  assert.match(review,/aria-label="按薪资筛选待核实岗位"[^>]*aria-pressed="true"/);
  assert.match(review,/作息和薪资未确认的岗位/);
  assert.match(review,/仅薪资未确认的岗位/);
  assert.doesNotMatch(review,/仅地点未确认的岗位|本日符合的岗位/);
  assert.match(review,/部分岗位有多个待核实原因/);
  snapshot.allowReviewCategories=['薪资'];
  const allowed=await renderView(snapshot,'jobs',{jobScope:'review',jobContext:{platform:'boss',dateFrom:today,dateTo:today,reviewDisposition:'allowed'}});
  assert.match(allowed,/仅薪资未确认的岗位.*允许投递/s);
  assert.doesNotMatch(allowed,/作息和薪资未确认的岗位|仅地点未确认的岗位/);
  const waiting=await renderView(snapshot,'jobs',{jobScope:'review',jobContext:{platform:'boss',dateFrom:today,dateTo:today,reviewDisposition:'waiting'}});
  assert.match(waiting,/作息和薪资未确认的岗位/);
  assert.match(waiting,/仅地点未确认的岗位/);
  assert.doesNotMatch(waiting,/仅薪资未确认的岗位/);
  const applied = await renderView(snapshot,'jobs',{jobScope:'all',jobContext:{platform:'boss',dateFrom:today,dateTo:today,dateSource:'application',applicationFilter:'sent'}});
  assert.match(applied,/本日投递的旧岗位.*已投递/s);
  assert.doesNotMatch(applied,/本日符合的岗位/);
  const range = await renderView(snapshot,'jobs',{jobScope:'all',jobContext:{platform:'boss',dateFrom:yesterday,dateTo:today}});
  assert.match(range,/昨日旧记录工程师/);
  assert.match(range,/本日符合的岗位/);
  assert.doesNotMatch(range,/本日投递的旧岗位/);
});

test('勾选公司条件后，列表和地图按当前判断区分跨区间与未披露人数，按日期回看也不放开限制', async () => {
  const snapshot = readSnapshot(emptyDir);
  const date = snapshot.summary.day;
  const reviewCategories = ['公司条件'];
  snapshot.allowReviewCategories = reviewCategories;
  const base = { platform:'boss', company:'示例公司', inScope:true, status:'review', reviewCategories,
    lifecycle:{group:'jobs',phase:'assess',assessment:'review',label:'待评估'},
    searchHistory:[{date,initial:'review',status:'review',reviewCategories}] };
  snapshot.workplaceJobs = [
    {...base,id:'partial',title:'人数跨区间岗位',reviewAllowed:false},
    {...base,id:'unknown',title:'人数未披露岗位',reviewAllowed:true},
  ];
  const {component} = loadBoard(snapshot);
  for (const range of [{},{dateFrom:date,dateTo:date}]) {
    const jobContext = {...range,reviewDisposition:'waiting'};
    const waiting = await renderView(snapshot,'catalog',{jobScope:'review',jobContext});
    assert.match(waiting,/人数跨区间岗位.*等待条件核实/s);
    assert.doesNotMatch(waiting,/人数未披露岗位|偏好允许待核实投递/);
    const mapContext = {...jobContext,scope:'review',view:'catalog',reviewDisposition:'allowed'};
    const rows = component.computed.mapJobs.call({snapshot,mapContext});
    assert.deepEqual(Array.from(rows,job=>job.id),['unknown']);
  }
});

test('作息待核实展示缺失详情与原文，已有方向排除结论不会回到当前待核实', async () => {
  const snapshot=readSnapshot(emptyDir);
  const today=snapshot.summary.day;
  const base={platform:'boss',company:'示例公司',city:'东莞',inScope:true,status:'review',reasons:['作息待核实'],
    reviewCategories:['作息'],tracked:false,places:[],workScheduleReview:'尚未采集岗位详情'};
  snapshot.workplaceJobs=[
    {...base,id:'missing',title:'缺详情的岗位'},
    {...base,id:'ambiguous',title:'作息含糊的岗位',workScheduleEvidence:'双休或大小周',workScheduleReview:'作息描述需确认'},
    {...base,id:'not-fit',title:'已排除方向的岗位',searchHistory:[{date:today,record:'added',initial:'review',status:'excluded',reason:'岗位方向不符合',
      screenReasons:['作息待核实'],matchAssessmentStatus:'excluded',matchReason:'岗位方向不符合'}]},
  ];
  const current=await renderView(snapshot,'jobs',{jobScope:'review',jobContext:{reviewCategory:'作息'}});
  assert.match(current,/缺详情的岗位[\s\S]*尚未采集岗位详情/);
  assert.match(current,/作息原文 · 双休或大小周/);
  assert.match(current,/作息描述需确认/);
  assert.match(current,/尚未采集岗位详情 1 · 作息描述需确认 1/);
  assert.doesNotMatch(current,/已排除方向的岗位/);
  const excluded=await renderView(snapshot,'jobs',{jobScope:'excluded',jobContext:{dateFrom:today,dateTo:today}});
  assert.match(excluded,/已排除方向的岗位/);
});

test('专项复核的匹配结论更新当前岗位分类并保留历史搜索记录', async () => {
  const snapshot=readSnapshot(emptyDir);
  const today=snapshot.summary.day;
  const observedAt=today+'T01:00:00.000Z',matchAt=today+'T03:00:00.000Z';
  const base={platform:'boss',company:'示例公司',city:'东莞',inScope:true,status:'review',reasons:['作息待核实'],
    reviewCategories:['作息'],tracked:false,places:[],matchAt,searchHistory:[{date:today,observedAt,record:'added',initial:'review',status:'review',
      reason:'作息待核实',screenReasons:['作息待核实'],reviewCategories:['作息']}]};
  snapshot.workplaceJobs=[
    {...base,id:'low',title:'销售岗位',match:'low',matchReason:'JD主要负责销售'},
    {...base,id:'high',title:'知识库工程师',status:'eligible',eligible:true,match:'high',matchReason:'RAG项目经验一致'},
    {...base,id:'unclear',title:'待查岗位',match:'review',matchReviewCategories:['岗位匹配'],matchReason:'职责尚未明确'},
  ];
  assert.match(await renderView(snapshot,'jobs',{jobScope:'excluded'}),/销售岗位[\s\S]*JD主要负责销售/);
  assert.match(await renderView(snapshot,'jobs',{jobScope:'matched'}),/知识库工程师/);
  const review=await renderView(snapshot,'jobs',{jobScope:'review'});
  assert.match(review,/待查岗位/);
  assert.match(review,/按岗位匹配筛选待核实岗位/);
  assert.doesNotMatch(review,/销售岗位|知识库工程师/);
  const history=await renderView(snapshot,'jobs',{jobScope:'review',jobContext:{dateFrom:today,dateTo:today}});
  assert.match(history,/销售岗位/);
});

test('已排除按主要原因筛选，旧的公司级排除在当前视图独立核对岗位', async () => {
  const snapshot=readSnapshot(emptyDir),today=snapshot.summary.day;
  const base={platform:'boss',company:'示例公司',city:'东莞',inScope:true,tracked:false,places:[],status:'review',reasons:['作息待核实'],reviewCategories:['作息']};
  const companyRecheck={reason:'同一公司有历史记录，当前岗位需独立核对',category:'岗位匹配',companyHistory:true};
  const observation={date:today,record:'added',initial:'review',status:'excluded',reason:'已有沟通或投递公司：示例公司',recheck:companyRecheck,exclusionCategory:'公司条件'};
  snapshot.workplaceJobs=[
    {...base,id:'new-job',title:'同公司新岗位',searchHistory:[observation]},
    {...base,id:'sent-job',title:'该岗位已投',tracked:true,applicationState:'applied',searchHistory:[observation]},
    {...base,id:'employer',title:'公司未披露的岗位',searchHistory:[{...observation,reason:'招聘主体未披露，无法确认新公司身份',recheck:{reason:'招聘主体待核实',category:'公司条件',companyHistory:false}}]},
    {...base,id:'salary-overlap',title:'薪资可谈的岗位',searchHistory:[{date:today,record:'added',initial:'review',status:'review',reason:'作息待核实',reviewCategories:['作息']}]},
    {...base,id:'salary',title:'薪资不足的岗位',status:'excluded',reasons:['薪资下限不足'],exclusionCategory:'薪资'},
    {...base,id:'direction',title:'职责不符的岗位',match:'low',matchAt:today+'T09:00:00Z',matchReason:'实际岗位为销售',exclusionCategory:'岗位方向'},
  ];
  const review=await renderView(snapshot,'jobs',{jobScope:'review'});
  assert.match(review,/同公司新岗位[\s\S]*当前岗位需独立核对/);
  assert.match(review,/公司未披露的岗位[\s\S]*招聘主体待核实/);
  assert.match(review,/薪资可谈的岗位[\s\S]*作息待核实/);
  assert.doesNotMatch(review,/该岗位已投/);
  const excluded=await renderView(snapshot,'jobs',{jobScope:'excluded',jobContext:{exclusionCategory:'薪资'}});
  assert.match(excluded,/按薪资筛选已排除岗位/);
  assert.match(excluded,/薪资不足的岗位/);
  assert.doesNotMatch(excluded,/职责不符的岗位|同公司新岗位/);
  const history=await renderView(snapshot,'jobs',{jobScope:'excluded',jobContext:{dateFrom:today,dateTo:today}});
  assert.match(history,/同公司新岗位/);
});

test('找岗位按筛选结果分页并在末页正确显示剩余岗位', async () => {
  const snapshot=readSnapshot(emptyDir);
  const base={platform:'boss',company:'示例公司',city:'东莞',inScope:true,eligible:true,status:'eligible',tracked:false,places:[]};
  snapshot.workplaceJobs=Array.from({length:45},(_,index)=>({...base,id:String(index),title:`示例岗位-${String(index+1).padStart(2,'0')}`}));
  const first=await renderView(snapshot,'jobs',{jobScope:'all'});
  assert.match(first,/第 1–20 条，共 45 条/);
  assert.match(first,/示例岗位-20/);
  assert.doesNotMatch(first,/示例岗位-21/);
  const last=await renderView(snapshot,'jobs',{jobScope:'all',jobContext:{page:3}});
  assert.match(last,/第 41–45 条，共 45 条/);
  assert.match(last,/示例岗位-45/);
  assert.doesNotMatch(last,/示例岗位-40/);
});

test('简历只用一个富文本编辑区，旧标题、加粗和列表可无损保存，分页不改选中文字',()=>{
  const {window}=loadBoard(readSnapshot(emptyDir));
  const template=window.JobTrailResume.template;
  assert.equal((template.match(/ref="host"/g)||[]).length,1);
  assert.doesNotMatch(template,/cv-preview|<cv-page\b|ref="resumeBody"|预览 PDF/);
  const doc=documentFrom({content:'姓名\n## 项目经历\n- 示例**项目**\n---\n教育经历'});
  const data=documentData(doc);
  assert.equal(data.content,'姓名\n项目经历\n示例项目\n教育经历');
  assert.equal(data.format[1].kind,'section');
  assert.deepEqual(data.format[2],{kind:'bullet',bold:[[2,4]]});
  assert.equal(data.format[3].pageBreak,true);
  assert.ok(documentFrom(data).eq(doc));
  let state=editorState(doc);
  const dispatch=tr=>{state=state.apply(tr);};
  const from=data.sections[0].offset+1;
  dispatch(state.tr.setSelection(state.selection.constructor.create(doc,from,from+4)));
  pageBreak(state,dispatch);
  assert.equal(state.doc.textContent,doc.textContent);
  assert.equal(documentData(state.doc).format[1].pageBreak,true);
  assert.equal(state.doc.textBetween(state.selection.from,state.selection.to),'项目经历');
  // ProseMirror maps Mod to Command on macOS and Control on Windows.
  const mac=process.platform==='darwin';
  const key=(key,shiftKey=false)=>state.plugins.some(p=>p.props.handleKeyDown?.(
    {state,dispatch},{key,shiftKey,metaKey:mac,ctrlKey:!mac}));
  assert.equal(key('z'),true);
  assert.ok(state.doc.eq(doc));
  assert.equal(mac ? key('z',true) : key('y'),true);
  assert.equal(state.doc.child(1).attrs.pageBreak,true);
  insertSection('技能清单')(state,dispatch);
  setKind('bullet')(state,dispatch);
  dispatch(state.tr.insertText('中文与 ** 字符'));
  const output=documentData(state.doc);
  assert.equal(output.sections.at(-1).title,'技能清单');
  assert.equal(output.format.at(-1).kind,'bullet');
  assert.ok(documentFrom(output).eq(state.doc));
});

test('主导航按求职顺序排列，进入面试的投递移出沟通队列，趋势和转化集中在复盘', async () => {
  const snapshot=readSnapshot(emptyDir);
  const linked={key:'one',company:'已约公司',platform:'boss',title:'开发',currentStage:'scheduled',
    interview:{id:'meeting',status:'scheduled'},events:[]};
  snapshot.records=[linked,{key:'two',company:'待沟通公司',platform:'51job',title:'开发',applied:true,events:[]}];
  snapshot.interviews=[{...linked,id:'meeting',recordKeys:['one'],status:'scheduled',rounds:[{date:null}]}];
  snapshot.effectiveness.funnel={sent:2,replies:1,interviews:1,offers:0,onboarded:0};
  const {component,window}=loadBoard(snapshot);
  assert.deepEqual(Object.values(component.data().navigation),['今天','机会池','投递与沟通','面试与 Offer','已结束','复盘']);
  const board=component.data();
  board.filters.stage='meeting_upcoming';
  assert.deepEqual(Array.from(component.computed.rows.call(board),r=>r.key),['one']);
  for(const [group,statuses] of Object.entries({
    upcoming:['scheduled','interviewing','interview'],waiting:['passed','awaiting_result','needs_review'],
    offer:['offer','accepted'],done:['declined','interview_failed','onboarded'],
  })) {
    for(const status of statuses) assert.equal(window.JobTrailInterviews.statusGroup(status),group);
  }
  const today=await renderView(snapshot,'progress');
  assert.match(today,/待确认.*已约公司/s);
  assert.doesNotMatch(today,/投递趋势|从投递到入职/);
  const communications=await renderView(snapshot,'records');
  assert.match(communications,/待我回复.*等 HR 回复.*可跟进.*沟通中.*待沟通公司/s);
  assert.doesNotMatch(communications,/已约公司/);
  const interviews=await renderView(snapshot,'interviews');
  assert.match(interviews,/待面试.*等结果.*Offer.*已结束.*已约公司/s);
  assert.doesNotMatch(interviews,/待沟通公司/);
  assert.match(await renderView(snapshot,'analysis'),/投递与面试概况.*已投递公司.*已面试公司.*各平台投递与面试.*从投递到入职.*投递趋势/s);
});

test('历史待核实可以跨阶段，机会池和已结束按岗位互斥',async()=>{
  const snapshot=readSnapshot(emptyDir);
  const job={inScope:true,platform:'boss',company:'示例公司',status:'review',reviewCategories:['作息'],reasons:['作息待核实']};
  snapshot.workplaceJobs=[
    ['jobs','chat','已开聊'],['records','sent','等 HR 回复'],['interviews','scheduled','已约面试'],['ended','rejected','对方拒绝'],
  ].map(([group,phase,label])=>({...job,id:phase,title:phase+'岗位',lifecycle:{group,phase,label}}));
  snapshot.savedJobs=snapshot.workplaceJobs.length;
  const pool=await renderView(snapshot,'jobs');
  assert.match(pool,/全部机会.*chat岗位/s);
  assert.doesNotMatch(pool,/sent岗位|scheduled岗位|rejected岗位/);
  const ended=await renderView(snapshot,'ended');
  assert.match(ended,/对方拒绝.*rejected岗位/s);
  assert.doesNotMatch(ended,/sent岗位|scheduled岗位|chat岗位/);
  const history=await renderView(snapshot,'catalog',{jobScope:'review'});
  for(const item of snapshot.workplaceJobs){
    assert.ok(history.includes(item.title));
    assert.ok(history.includes('当前进度 · '+item.lifecycle.label));
  }
});

test('今日待办、找岗位与地图展示相同收藏，未跟踪和待核实状态分开呈现', async () => {
  const snapshot = readSnapshot(emptyDir);
  const job = { platform:'boss',id:'x',company:'示例公司',title:'应用工程师',city:'深圳',
    inScope:true,eligible:true,tracked:false,newMatched:true,match:'high',status:'eligible',salary:'12K',
    favoriteAt:new Date().toISOString(),places:[{id:'p',kind:'work',address:'示例工作地址'}] };
  snapshot.workplaceJobs = [job, {...job,id:'other',title:'需核实岗位',eligible:false,tracked:true,
    newMatched:false,status:'review',favoriteAt:null,reasons:['薪资下限待核实']}];
  snapshot.savedJobs = 2;
  snapshot.summary.newMatched = 1;
  assert.match(await renderView(snapshot,'progress'),/应用工程师/);
  const saved = await renderView(snapshot,'jobs',{jobScope:'favorites'});
  assert.match(saved,/已收藏/);
  assert.match(saved,/未跟踪/);
  assert.doesNotMatch(saved,/需核实岗位/);
  assert.match(await renderView(snapshot,'jobs',{jobScope:'all'}),/薪资下限待核实/);
  assert.match(await renderView(snapshot,'nearby'),/已收藏/);
});

test('岗位详情、分析和地图保留智联链接，展示跟进及公司偏好控件', async () => {
  const snapshot = readSnapshot(emptyDir);
  const url='https://www.zhaopin.com/jobdetail/CC_1.htm';
  const row={id:0,platform:'zhaopin',company:'演示公司',title:'岗位 A',hasThread:true,
    stage:'waiting',events:[],availability:'open',needsReply:true,followupCount:1,distanceKm:2.3,url};
  snapshot.records.push(row);
  snapshot.workplaceJobs.push({...row,places:[{id:'place',address:'示例地址',kind:'work'}]});
  const progress=await renderView(snapshot,'progress',{detailItem:row});
  assert.ok(progress.includes(url));
  assert.ok(progress.includes('停止跟进') && progress.includes('公司偏好'));
  assert.ok((await renderView(snapshot,'nearby')).includes(url));
  for (const dimension of ['platform','salary','area','role']) {
    snapshot.effectiveness[dimension]=[{label:'测试组',count:2,known:1,unknown:1,replied:1,waiting:0,interviews:0,replyRate:1}];
    const html=await renderView(snapshot,'analysis',{dimension});
    assert.ok(html.includes('100.0%') && html.includes('测试组'));
  }
});

test('投递趋势跨月按北京时间统计已确认动作，排除待核实、开聊、补录时间和窗口以外的日期', async () => {
  const snapshot = readSnapshot(emptyDir);
  snapshot.summary.day = '2026-01-02';
  const sent = { date: '2026-01-02', result: 'verified', kind: 'apply' };
  snapshot.events = [
    sent, { ...sent, kind:'resume_sent' }, { ...sent, date:'2025-12-27' },
    { ...sent, date:'2025-12-26' }, { ...sent, date:'2025-12-05' },
    { ...sent, result:'pending' }, { ...sent, result:'failed' }, { ...sent, kind:'contact' },
    { ...sent, kind:'message' }, { ...sent, date:null, loggedAt:'2026-01-02T12:30:00Z' },
    { ...sent, date:'2026-01-03' },
  ];
  for (const [period,total] of [[7,3],[14,4],[30,5]]) {
    const html = await renderView(snapshot,'analysis',{ period });
    assert.ok(html.includes('已确认投递 <b>' + total + '</b>'));
    assert.ok(html.includes('2026-01-02 已投递 2 次'));
    assert.ok(!html.includes('NaN'));
  }
  const first = await renderView(snapshot,'analysis',{ period:7, pointIndex:0 });
  assert.ok(first.includes('2025-12-27 已投递 1 次'));
});

test('按平台和动作打开投递明细，保留只开聊、已读未回与操作历史的区别', async () => {
  const snapshot = readSnapshot(emptyDir);
  snapshot.records = [
    { id:1, platform:'boss', stage:'waiting', contacted:true, read:true, title:'智能产品经理' },
    { id:2, platform:'boss', stage:'waiting', applied:true, contacted:true, resumeSent:true, read:true, title:'数据产品经理', events:[] },
    { id:3, platform:'liepin', stage:'talking', contacted:true, title:'平台产品经理' },
    { id:4, platform:'boss', stage:'unknown', title:'待核实工程师' },
  ];
  const filters = { query:'', platform:'boss', kind:'contact_only', order:'recent' };
  const rows = await renderView(snapshot,'records',{ filters });
  assert.ok(rows.includes('智能产品经理') && rows.includes('class="read-mark"'));
  assert.doesNotMatch(rows,/数据产品经理|平台产品经理/);
  const sent = await renderView(snapshot,'records',{
    filters: { ...filters, stage:'waiting', flag:'read', kind:'sent' },
    detailItem: snapshot.records[1],
  });
  const table = sent.match(/<table[\s\S]*?<\/table>/)[0];
  assert.match(table,/数据产品经理/);
  assert.match(table,/>已发简历<\/td>/);
  assert.doesNotMatch(table,/正式投递|会话发简历|主动开聊|待核实工程师|智能产品经理/);
  assert.match(sent,/正式投递 \/ 会话发简历 \/ 主动开聊/);
  const other = await renderView(snapshot,'records',{ filters: { ...filters, kind:'other' } });
  assert.match(other,/待核实工程师/);
  assert.doesNotMatch(other,/数据产品经理|智能产品经理/);
  snapshot.events = [{ platform:'boss', kind:'contact', title:'操作记录岗位', result:'verified' }];
  const history = await renderView(snapshot,'records',{ mode:'events' });
  assert.match(history,/操作记录岗位/);
  assert.doesNotMatch(history,/智能产品经理/);
});

test('待核实列表和操作详情展示核实阶段、原编号与处理提示',async()=>{
  const snapshot=readSnapshot(emptyDir);
  const row={id:197,platform:'boss',kind:'apply',title:'工程师',result:'pending',
    recovery:{label:'已尝试，待核实',hint:'只核对原岗位的投递记录。',attemptedAt:'2026-01-01T12:30:00Z'}};
  snapshot.events=[row];
  const html=await renderView(snapshot,'records',{mode:'events',detailMode:'events',detailItem:row});
  assert.match(html,/已尝试，待核实/);
  assert.match(html,/尝试于/);
  assert.match(html,/操作 #197 · 只核对原岗位的投递记录/);
});

test('未回复岗位单列，已发简历总数仍能打开包含归档的完整明细', () => {
  const snapshot = readSnapshot(emptyDir);
  snapshot.summary.unanswered = 1;
  snapshot.records = [
    {id:1,platform:'boss',applied:true,currentStage:'waiting'},
    {id:2,platform:'boss',applied:true,currentStage:'unanswered'},
  ];
  const { component } = loadBoard(snapshot);
  const board = { ...component.data(), ...component.methods };
  const rows = () => component.computed.rows.call(board);
  assert.equal(rows().length,1);
  assert.equal(rows()[0].id,1);
  board.showArchive();
  assert.equal(rows().length,1);
  assert.equal(rows()[0].id,2);
  board.chooseView('progress');
  board.showWork('', 'sent');
  assert.equal(rows().length,2);
  board.activeInterviews = component.computed.activeInterviews.call(board);
  assert.equal(rows().length,component.computed.metrics.call(board)[0].value);
});

test('看板静态资源仅从本机白名单加载，包含离线字体及交互动效', async t => {
  const server = createDashboardServer(emptyDir);
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port + '/';
  const home = await (await fetch(origin)).text();
  const local = [...home.matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map(match => match[1]);
  assert.ok(!local.includes('node_modules/leaflet/dist/leaflet.js'));
  for (const name of new Set([...local, 'node_modules/leaflet/dist/leaflet.js', 'node_modules/leaflet.markercluster/dist/leaflet.markercluster.js',
    'node_modules/gcoord/dist/gcoord.global.prod.js', 'assets/motion/motion.js', 'assets/moments/moments.js',
    'assets/moments/lib.js', 'assets/moments/cursor-spotlight/moment.css', 'assets/moments/cursor-spotlight/moment.js'])) {
    const response = await fetch(origin + name);
    assert.equal(response.status, 200, name);
    if (name.endsWith('.woff2')) assert.equal(response.headers.get('content-type'), 'font/woff2');
    await response.arrayBuffer();
  }
  assert.equal((await fetch(origin + 'assets/private.json')).status, 404);
});

test('总览快捷入口从旧筛选和操作历史切换到正确的明细列表', () => {
  const { component, location } = loadBoard(readSnapshot(emptyDir), '#records');
  const board = { ...component.data(), ...component.methods };
  assert.equal(board.view, 'records');
  board.chooseMode('events');
  board.filters.query = '旧搜索';
  board.page = 2;
  board.chooseView('progress');
  board.showWork('', '', 'boss');
  assert.equal(location.hash, '#records');
  assert.equal(board.mode, 'records');
  assert.equal(board.page, 0);
  assert.equal(board.filters.query, '');
  assert.equal(board.filters.platform, 'boss');
  board.showWork('unknown');
  assert.equal(board.filters.platform, 'boss');
  assert.equal(board.filters.stage, 'unknown');
  board.showWork('unknown');
  assert.equal(board.filters.stage, '');
  board.chooseView('progress');
  board.showWork(undefined,'sent');
  assert.equal(board.filters.kind,'sent');
  assert.equal(board.filters.platform,'');
  board.chooseView('progress');
  board.showWork('reply');
  assert.equal(board.filters.stage,'');
  assert.equal(board.filters.flag,'reply');
  assert.equal(board.filters.kind,'');
  board.chooseFlag('read');
  assert.equal(board.filters.flag,'read');
  board.chooseFlag('read');
  assert.equal(board.filters.flag,'');
  board.chooseFlag('followup');
  board.chooseMode('events');
  assert.equal(board.filters.flag,'');
});

test('高德底图选点会转回 WGS84，重新显示时与原选点对齐', () => {
  const gcoord = require('gcoord');
  const window = { gcoord };
  runInNewContext(read('nearby.js'), { window });
  const picked = { lat: 22.9491, lng: 113.8848 };
  const methods = window.JobTrailNearby.methods;
  const panel = { pick:{ type:'home' }, drawPreview() {} };
  methods.handleMapClick.call(panel,picked);
  const saved = panel.homeDraft;
  assert.ok(Math.abs(saved.lng - picked.lng) > .001, '保存时需要换算，不能直接存底图坐标');
  let center;
  panel.mapKit = { map: { setView(point) { center = point; } } };
  methods.selectHomeMatch.call(panel,saved);
  assert.ok(Math.abs(center[0] - picked.lat) < .00001);
  assert.ok(Math.abs(center[1] - picked.lng) < .00001);
});

test('高德底图返回拒绝时不绘制响应图片，并暂停请求', async () => {
  let removed = false;
  let decodeCalled = false;
  const tiles = { on() {}, addTo() {}, remove() { removed = true; } };
  const L = { gridLayer: () => tiles, Util: { template: (s,values) =>
    s.replace(/\{(\w+)\}/g,(_,key) => values[key]) }, markerClusterGroup() {} };
  const window = { L, gcoord: require('gcoord') };
  let requested;
  const fetch = async (url, options) => {
    requested = { url, options };
    return { ok: false, status: 403 };
  };
  const createImageBitmap = () => { decodeCalled = true; throw new Error('Should not decode a denied tile'); };
  runInNewContext(read('nearby.js'), {
    L, window, fetch, AbortController, createImageBitmap,
    document: { createElement(tag) { assert.equal(tag,'canvas'); return {}; } },
  });
  const panel = {
    $refs: { mapContainer: { isConnected:true } },
    mapKit: { map:{} },
    createMap() {}, drawMarkers() {}, fitLocations() {},
  };
  await window.JobTrailNearby.mounted.call(panel);
  const status = await new Promise(resolve => {
    tiles.createTile({ x:835, y:444, z:10 }, error => {
      assert.ok(error);
      queueMicrotask(() => resolve(panel.tileError));
    });
  });
  assert.match(requested.url,/^https:\/\/webrd0[1-4]\.is\.autonavi\.com\/appmaptile\?.*x=835&y=444&z=10$/);
  assert.equal(requested.options.credentials,'omit');
  assert.equal(status,'blocked');
  assert.equal(removed,true);
  assert.equal(decodeCalled,false);
});

test('网页设置薪酬范围时不能同时留空，可以只填上限', () => {
  const { window } = loadBoard(readSnapshot(emptyDir));
  const component = window.JobTrailProfile;
  const page = { ...component.data.call({}), ...component.methods };
  const saved = readDashboardProfile(emptyDir);
  page.fillPreferences(saved.preferences);
  page.salaryMode = 'range';
  assert.match(page.invalid(true)[1],/至少填写一项/);
  page.prefs.monthlyMaxCny = 20000;
  assert.equal(page.invalid(true),null);
  page.prefs.monthlyMinCny = 22000;
  assert.match(page.invalid(true)[1],/下限不能超过上限/);
  page.prefs.monthlyMinCny = '';
  assert.equal(page.invalid(true),null);
});
