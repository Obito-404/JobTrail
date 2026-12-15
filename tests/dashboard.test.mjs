import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { readSnapshot } from '../dashboard/snapshot.mjs';
import { doctor } from '../.agents/skills/job-search/scripts/doctor.mjs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

const read = name => readFileSync(new URL('../dashboard/' + name, import.meta.url), 'utf8');
const require = createRequire(new URL('../dashboard/package.json', import.meta.url));
const { createSSRApp } = require('vue');
const { renderToString } = require('vue/server-renderer');
const { compile } = require('@vue/compiler-dom');
const source = read('index.template.html');
const root = source.slice(source.indexOf('<div id="app"'),source.indexOf('<template id="profile-panel">'));
const profile = source.split('<template id="profile-panel">')[1].split('<template id="nearby-panel">')[0]
  .trim().replace(/<\/template>$/, '');
const map = source.split('<template id="nearby-panel">')[1].split('<script type="application/json"')[0].trim()
  .replace(/<\/template>$/, '');
const emptyDir = join(tmpdir(),randomUUID());

export async function renderView(snapshot, view, overrides = {}) {
  let component;
  const window = {};
  const document = { getElementById: () => ({ textContent: JSON.stringify(snapshot) }) };
  const Vue = { createApp(app) { component = app; return { component() { return this; }, mount() {} }; } };
  const context = { window, document, Vue, location:{protocol:'http:'} };
  runInNewContext(read('chats.js'), context);
  runInNewContext(read('selection.js'), context);
  runInNewContext(read('nearby.js'), context);
  runInNewContext(read('profile.js'), context);
  runInNewContext(read('board.js'), context);
  const app = createSSRApp({ ...component, template:root, data:()=>({...component.data(),view,...overrides}) });
  app.component('nearby-panel', { ...window.JobTrailNearby, template:map });
  app.component('profile-panel', { ...window.JobTrailProfile, template:profile });
  app.component('job-list', window.JobTrailSelection);
  app.component('chat-panel', window.JobTrailChats);
  return renderToString(app);
}

test('全新安装时不写数据库，doctor 本机模式列出四个平台', async () => {
  const result = await doctor(emptyDir,[],true);
  assert.equal(result.database.status,'missing');
  assert.equal(result.platforms.length,4);
  assert.ok(result.platforms.every(platform=>platform.login==='not_checked'));
  assert.equal((await doctor(emptyDir,['zhaopin'],true)).platforms.length,1);
});

test('Vue 模板可编译，空库的五个视图可渲染', async () => {
  compile(root);
  compile(map);
  compile(profile);
  const snapshot = readSnapshot(emptyDir);
  const welcome = await renderView(snapshot,'progress');
  assert.ok(welcome.includes('添加简历') && welcome.includes('设置偏好') && welcome.includes('回到对话找岗位'));
  assert.doesNotMatch(welcome,/暂无进展/);
  assert.match(await renderView(snapshot,'progress',{connected:false}),/当前筛选没有记录/);
  assert.match(await renderView(snapshot,'jobs'),/还没有收录岗位/);
  assert.match(await renderView(snapshot,'profile'),/简历与偏好/);
  assert.match(await renderView(snapshot,'analysis'),/已核实样本回复率/);
  assert.match(await renderView(snapshot,'analysis',{dimension:'copy'}),/还没有带分类/);
  assert.match(await renderView(snapshot,'nearby'),/暂无工作地点|当前筛选没有工作地点/);
});

test('今日待办、选岗位与地图展示相同收藏，未跟踪和待核实状态分开呈现', async () => {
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
  for (const dimension of ['platform','salary','area','role','copy']) {
    snapshot.effectiveness[dimension]=[{label:'测试组',count:2,known:1,unknown:1,replied:1,waiting:0,interviews:0,replyRate:1}];
    const html=await renderView(snapshot,'analysis',{dimension});
    assert.ok(html.includes('100.0%') && html.includes('测试组'));
  }
});
