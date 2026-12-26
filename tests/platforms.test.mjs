import test from 'node:test';
import { strict as assert } from 'node:assert';
import { runInNewContext } from 'node:vm';
import { adapter, normalizeCards, readCards, readIdentity, readControls } from '../.agents/skills/jobtrail/scripts/platforms/index.mjs';
import { applicationPage,missingApplications } from '../.agents/skills/jobtrail/scripts/platforms/applications.mjs';
import { readBossInterviewPage } from '../.agents/skills/jobtrail/scripts/boss-interviews.mjs';
import { collectBossChats } from '../.agents/skills/jobtrail/scripts/boss-chat.mjs';
import { detailPatch } from '../.agents/skills/jobtrail/scripts/detail-page.mjs';
import { publicJobUrl } from '../.agents/skills/jobtrail/scripts/job-links.mjs';

const common={title:'应用开发',company:'示例企业'};
const visible={getClientRects:()=>[{}]};
const render=(fn,spec,document,location={hostname:'www.'+spec.domain})=>
  runInNewContext('('+fn.toString()+')(spec)',{spec,document,location,URL});
const pageAt=(id,document)=>({evaluate:async(fn,arg)=>render(fn,arg,document,{hostname:'www.'+adapter(id).spec.domain})});

test('无超链接卡片仅接受已知平台的编号，拒绝跨卡片链接',()=>{
  const job={...common,cardId:'12345678'};
  const lp=normalizeCards('liepin',[{...job,kind:1},{...job,kind:'2'},{...job,kind:3},
    {...job,kind:1,url:'https://www.liepin.com/a/45678912.shtml'}]);
  assert.deepEqual(lp.jobs.map(j=>j.id),['12345678','1912345678']);
  assert.equal(lp.unrecognized,2);
  assert.equal(normalizeCards('51job',[job]).jobs[0].url,'https://jobs.51job.com/all/12345678.html');
  assert.equal(normalizeCards('51job',[{...job,cardId:'1/2'},{...job,url:'https://jobs.51job.com/sh/42.html'},
    {...job,url:'https://host.invalid/sh/12345678.html'}]).unrecognized,3);
  const salary=normalizeCards('boss',[{...common,url:'https://www.zhipin.com/job_detail/demo.html',salaryLabel:'\uE031K'}]);
  assert.equal(salary.jobs[0].salaryLabel,undefined);
});

test('解析渲染卡片而不依赖 CSS 哈希，错误属性只影响该行',()=>{
  const spec=adapter('liepin').spec;
  const card={...visible,parentElement:{closest:()=>null},querySelector:()=>null,matches:()=>false,
    hasAttribute:()=>true,getAttribute:()=>encodeURIComponent(JSON.stringify({jobKind:'2',jobId:'12345678'})),
    querySelectorAll:()=>[{title:common.title},{title:common.company}],
    innerText:'应用开发\n12-18k\n本科\n示例企业\n广州'};
  const data=render(readCards,spec,{querySelectorAll:()=>[card,{...card,getAttribute:()=>'bad %'}]});
  const result=normalizeCards('liepin',data);
  assert.equal(result.unrecognized,1);
  assert.equal(result.jobs[0].location,'广州');
  assert.equal(result.jobs[0].salaryLabel,'12-18k');
});

test('智联分栏按卡片和右侧标题、公司、链接交叉核对，不复制旧链接',async()=>{
  const rows=[{...common,splitIndex:0,active:true},{...common,title:'系统开发',splitIndex:1}];
  const href='https://www.zhaopin.com/jobdetail/CC123.htm';
  let clicked=0,allowed=0;
  const page={snapshot:async()=>rows[1].title,click:async()=>{assert.equal(allowed,1);clicked++},
    waitForFunction:async()=>true,evaluate:async(fn)=>fn.name==='readCards'?structuredClone(rows):fn.name==='selectedJob'?href:'/jobdetail/CC123.htm'};
  const r=await adapter('zhaopin').listings(page,{beforeSelect:async()=>allowed++});
  assert.equal(clicked,1);
  assert.equal(r.jobs.length,1);
  assert.equal(r.unrecognized,1);
  assert.ok(r.warning);
  const limited=await adapter('zhaopin').listings(page,{limit:0,beforeSelect:assert.fail});
  assert.equal(limited.unrecognized,1);
  const unknown=await adapter('zhaopin').listings({evaluate:async fn=>fn.name==='readCards'?[]:false});
  assert.match(unknown.warning,/无法识别/);
  page.waitForFunction=async()=>{throw new Error('user_control')};
  await assert.rejects(adapter('zhaopin').listings(page),/user_control/);
});

test('账号读数必须唯一且可见，识别投递和仅沟通的不同按钮',()=>{
  const spec=adapter('51job').spec;
  const el=innerText=>({...visible,innerText,getAttribute:()=>null,querySelectorAll:()=>[]});
  const nodes=[el('甲'),el('甲'),{...el('乙'),getClientRects:()=>[]}];
  const read=()=>render(readIdentity,spec,{querySelectorAll:()=>nodes});
  assert.equal(read(),'甲');
  nodes.push(el('乙'));
  assert.equal(read(),null);
  const controls=s=>Array.from(render(readControls,s,{querySelectorAll:()=>[el('立即投递'),el('聊一聊'),{...el('发送'),disabled:true}]}));
  assert.deepEqual(controls(spec),['立即投递']);
  assert.deepEqual(controls(adapter('liepin').spec),['立即投递','聊一聊']);
  assert(!adapter('liepin').spec.apply.includes('聊一聊'));
});

test('旧投递链接仅提取同平台岗位，保留被查看和投递成功的区别',()=>{
  const alt='https://www.liepin.com/lptjob/12345678';
  assert.equal(publicJobUrl(alt,'liepin','1912345678'),'https://www.liepin.com/job/1912345678.shtml');
  assert.equal(publicJobUrl(alt,'liepin','12345678'),null);
  assert.equal(publicJobUrl(alt,'boss'),null);
  const href='http://jobs.zhaopin.com/CC123.htm';
  assert.equal(publicJobUrl(href),null);
  const data=applicationPage('zhaopin',{rows:[{href,status:'被HR查看'},{href:'http://evil.invalid/CC123.htm'}]});
  assert.equal(data.rows[0].jobId,'CC123');
  assert.equal(data.rows[0].status,'被HR查看');
  assert.equal(data.unrecognized,1);
});

test('新职位独立识别万人员工规模，不需要历史记录',()=>{
  const row={...common,platform:'zhaopin',id:'CC123',url:'https://www.zhaopin.com/jobdetail/CC123.htm'};
  const patch=detailPatch(row,{status:'found',detail:{...common,description:'企业应用研发',size:'10000人以上'}});
  assert.deepEqual(patch.companySize,{minEmployees:10000,maxEmployees:null});
});

test('补录建议排除被查看、结果待核实以及已有历史，重复行只提议一次',()=>{
  const row={...common,jobId:'CC123',jobUrl:'https://www.zhaopin.com/jobdetail/CC123.htm',
    local:'unrecorded',status:'成功投递',dateLabel:'2026-03-21 09:18:33'};
  const propose=(rows,filter='投递成功')=>missingApplications('zhaopin','A',{rows,filter});
  assert.equal(propose([row],'被查看').length,0);
  assert.equal(propose([{...row,local:'pending'},{...row,local:'verified'},{...row,status:'被HR查看'}]).length,0);
  const input=propose([row,row]);
  assert.equal(input.length,1);
  assert.equal(input[0].eventDate,'2026-03-21');
});

test('猎聘没有原生标识时，已选会话只允许核对内容和方向，系统提示不算来信',async()=>{
  const item=(system=false)=>({...visible,parentElement:{closest:()=>null},querySelector:s=>{
    if(s==='.im-ui-message-item-body')return system?null:{matches:k=>k.endsWith('-send')};
    if(s==='.im-ui-system-tip')return system?{}:null;
    return null;
  }});
  const pane={...visible,innerText:'联系人\n沟通',querySelectorAll:()=>[item(),item(true)]};
  const contact={...visible,querySelector:()=>({innerText:'联系人'})};
  const page=pageAt('liepin',{querySelectorAll:s=>s==='.im-ui-contact-list-item.active'?[contact]:s==='.im-ui-chat-container'?[pane]:[]});
  const site=adapter('liepin'),summary=await site.visibleChat(page),last=await site.latestMessage(page);
  assert.deepEqual(Array.from(summary.messages,m=>m.direction),['outgoing','system']);
  assert.equal(last.direction,'outgoing');
  assert.equal(last.readOnly,true);
  assert.equal(last.id,null);
  pane.innerText='已切换的会话';
  assert.equal(await site.latestMessage(page),null);
});

test('猎聘正文不含已读回执，时间提示和营销卡片不会覆盖末条聊天消息',async()=>{
  const item=({direction,text,receipt,wrapper,tip,time,card})=>{
    const body=direction && {matches:s=>s.includes('.im-ui-message-item-'+direction)};
    const nodes=[
      ['.im-ui-message-item-body',body],
      ['.im-ui-system-tip.format-time',time && {innerText:time}],
      ['.im-ui-common-message-card.im-ui-common-message-card-center',card && {innerText:card}],
      ['.im-ui-system-tip:not(.format-time)',tip && {innerText:tip}],
      ['.im-ui-message-item-normal-message-wrapper',wrapper && {innerText:wrapper}],
      ['.im-ui-txt',text && {innerText:text}],
      ['.im-ui-message-read-status',receipt && {innerText:receipt}],
    ];
    return {...visible,parentElement:{closest:()=>null},querySelector:s=>{
      if(s==='.im-ui-system-tip') return tip || time ? {innerText:tip||time} : null;
      if(s==='.format-time') return time ? {innerText:time} : null;
      return nodes.find(([selector,node])=>node && s.split(', ').includes(selector))?.[1] ?? null;
    }};
  };
  const rows=[
    item({direction:'recv',wrapper:'旧版正文'}),
    item({direction:'send',text:'上一条',wrapper:'上一条\n已读',receipt:'已读'}),
    item({direction:'receive',text:'您好',time:'10:30'}),
    item({direction:'send',text:'谢谢邀请',wrapper:'谢谢邀请\n未读',receipt:'未读'}),
    item({tip:'系统提醒'}),
    item({time:'11:00',card:'平台推荐'}),
  ];
  const pane={...visible,innerText:'联系人\n沟通',querySelectorAll:()=>rows};
  const contact={...visible,querySelector:()=>({innerText:'联系人'})};
  const page=pageAt('liepin',{querySelectorAll:s=>s==='.im-ui-contact-list-item.active'?[contact]:s==='.im-ui-chat-container'?[pane]:[]});
  const site=adapter('liepin'),chat=await site.visibleChat(page);
  assert.deepEqual(Array.from(chat.messages,m=>m.direction),['incoming','outgoing','incoming','outgoing','system','system']);
  assert.deepEqual(Array.from(chat.messages,m=>m.text),['旧版正文','上一条','您好','谢谢邀请','系统提醒',null]);
  assert.equal(chat.messages[1].read,true);
  assert.equal(chat.messages[2].dateLabel,'10:30');
  assert.equal(chat.latest.text,'谢谢邀请');
  assert.equal(chat.latest.read,false);
  assert.equal((await site.latestMessage(page)).direction,'outgoing');
});

test('智联未标方向时须核实左侧头像和气泡排列，只读正文且不重复内层消息',async()=>{
  const box=(left,width)=>({...visible,getBoundingClientRect:()=>({left,right:left+width,width})});
  const item=({mark,flexDirection='row',avatar=box(10,30),body=box(40,120),system=false,nested=false}={})=>{
    const bubble={flexDirection,classList:{contains:s=>s==='im-message__bubble--'+mark},
      querySelector:s=>s==='.im-message__bubble-avatar-wrap'?avatar:s==='.im-message__bubble-inner-wrap'?body:null};
    return {...visible,parentElement:{closest:()=>nested?{}:null},classList:{contains:s=>system && s==='im-message--tip'},
      querySelector:s=>s==='.im-message__bubble'?bubble:s==='.im-msg-text'?{innerText:'正文'}:null};
  };
  const rows=[item({mark:'me',flexDirection:'row-reverse'}),item({mark:'other'}),item(),item({nested:true}),item({system:true})];
  const pane={...visible,innerText:'联系人\n工程师',querySelectorAll:()=>rows};
  const contact={...visible,querySelector:s=>({innerText:s.includes('name')?'联系人':'工程师'})};
  const document={querySelectorAll:s=>s.startsWith('.im-session-item')?[contact]:s==='.im-page__main'?[pane]:[]};
  const page={evaluate:async(fn,spec)=>runInNewContext('('+fn.toString()+')(spec)',{
    spec,document,location:{hostname:'i.zhaopin.com'},getComputedStyle:el=>({flexDirection:el.flexDirection}),
  })};
  const site=adapter('zhaopin');
  const chat=await site.visibleChat(page);
  assert.deepEqual(Array.from(chat.messages,m=>m.direction),['outgoing','incoming','incoming','system']);
  assert.equal(chat.latest.text,'正文');
  assert.equal(chat.readOnly,true);
  const last=await site.latestMessage(page);
  assert.equal(last.direction,'incoming');
  assert.equal(last.readOnly,true);
  assert.equal(last.id,null);
  assert.equal(last.threadId,null);
  for(const layout of [{flexDirection:'row-reverse'},{avatar:null},{avatar:box(30,30)},{avatar:box(10,0)},
    {body:box(40,0)},{body:{getClientRects:()=>[]}}]){
    rows[2]=item(layout);
    assert.equal((await site.visibleChat(page)).latest.direction,null);
    assert.equal(await site.latestMessage(page),null);
  }
});

test('BOSS 历史卡与当前场次分开，只有明确的零计数才确认空列表',()=>{
  const document={body:{innerText:'面试 0感兴趣 2\n以下是历史数据'},querySelectorAll:s=>s.includes('noninterview')?[visible]:[]};
  const read=()=>render(readBossInterviewPage,{},document,{href:'https://www.zhipin.com/web/geek/recommend?tab=3&page=1'});
  assert.equal(read().historical,1);
  assert.equal(read().empty,true);
  document.body.innerText='面试 1\n以下是历史数据';
  assert.equal(read().empty,false);
});

test('BOSS 的空角标不是未读，也不能单凭它认定可以快速跳过',async()=>{
  const row={...visible,innerText:'会话',querySelectorAll:()=>[]};
  const site=adapter('boss');
  const page=pageAt('boss',{querySelectorAll:()=>[row],querySelector:s=>s.includes('label-list')?{innerText:'全部'}:{textContent:''}});
  assert.equal((await site.conversations(page)).unread,null);
  row.querySelectorAll=()=>[{...visible,innerText:'1'}];
  assert.equal((await site.conversations(page)).unread,true);
});

test('BOSS 单条会话只读当前页，末条发生变化就丢弃结果',async()=>{
  const site=adapter('boss');
  const latest={id:'native-1',direction:'outgoing'};
  const chat={messages:[latest,{id:'tip',direction:'system'}],more:true};
  let live=latest;
  const page={evaluate:async fn=>fn.name==='readBossMessage'?live:chat};
  const data=await site.visibleChat(page);
  assert.equal(data.partial,true);
  assert.equal(data.latest.id,latest.id);
  live={...latest,id:'native-2'};
  assert.equal(await site.visibleChat(page),null);
});

test('BOSS 查过未读后才接受空角标，缺失的角标和新增未读均拦截采集',async()=>{
  const list={querySelectorAll:()=>[],querySelector:()=>null};
  let counter={textContent:''};
  const document={title:'沟通',querySelector:s=>s==='.nav-chat-num'?counter:
    s==='.user-list-content'?list:s.includes('label-list')?{innerText:'全部'}:null};
  const page={evaluate:fn=>render(fn,{},document,{hostname:'www.zhipin.com',pathname:'/web/geek/chat'})};
  const check=async()=> (await collectBossChats(page,{unreadChecked:true},assert.fail,assert.fail)).stop;
  assert.equal(await check(),'list');
  counter=null;
  assert.equal(await check(),'unread');
  counter={textContent:'1'};
  assert.equal(await check(),'unread');
  counter={textContent:''};
  list.querySelectorAll=()=>[visible];
  assert.equal(await check(),'unread');
});

test('前程无忧微信联系入口不当作没有未读私信',async()=>{
  const document={querySelectorAll:()=>[],querySelector:()=>({...visible,innerText:'直接跟HR沟通\n微信扫一扫'})};
  const page={evaluate:(fn,spec)=>render(fn,spec,document,{hostname:'jobs.51job.com'})};
  const result=await adapter('51job').conversations(page);
  assert.equal(result.unread,null);
  assert.equal(result.channel,'wechat');
  assert.equal(result.manual,true);
});

test('前程无忧只接受同一岗位的城市路径跳转',async()=>{
  const row={...common,id:'12345678',url:'https://jobs.51job.com/all/12345678.html'};
  let actual=row.url.replace('/all/','/shenzhen/');
  const page={goto:async()=>{},waitForFunction:async()=>true,evaluate:async(fn,url)=>{
    if(fn.name==='readPlatformWorkplaces')return {points:[]};
    if(url!==actual)return {status:'redirected',actual};
    return {status:'found',detail:{...common,description:'企业应用开发'}};
  }};
  const site=adapter('51job');
  assert.equal((await site.detail(page,row)).patch.url,actual);
  actual=actual.replace('12345678','99999999');
  assert.equal((await site.detail(page,row)).status,'redirected');
});

test('前程无忧只从可核实申请日期的记录建议补录，保留邀面试状态',async()=>{
  const href='https://jobs.51job.com/sh/123.html';
  const parent={innerText:'应用开发\n申请于2026-02-09',querySelector:()=>({innerText:common.company})};
  const job={...visible,href,pathname:'/sh/123.html',innerText:common.title,
    parentElement:{parentElement:parent},closest:()=>null,querySelector:()=>null};
  const tab={...visible,innerText:'全部'};
  const document={body:{innerText:''},querySelectorAll:s=>s.includes('.myStates')?[tab]:s.includes('.apox')?[job]:[]};
  const page={evaluate:(fn,spec)=>render(fn,spec,document,{href:'https://i.51job.com/userset/my_apply.php'})};
  const read=async()=>{
    const view=await adapter('51job').applications(page);
    view.rows[0].local='unrecorded';
    return missingApplications('51job','A',view);
  };
  assert.equal((await read())[0].eventDate,'2026-02-09');
  tab.innerText='邀面试';
  assert.equal((await read()).length,0);
  tab.innerText='全部';
  parent.innerText='申请于昨天';
  assert.equal((await read()).length,0);
});
