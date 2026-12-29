import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import {
  openStore, saveActiveAccount, savePreferences, saveResume, saveJobs, saveMatches,
  reserveAction, finishAction, listActions, saveMessages, saveGrant, saveJobProgress, setting,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { clickReserved } from '../.agents/skills/jobtrail/scripts/workflows/browser.mjs';
import { adapter } from '../.agents/skills/jobtrail/scripts/platforms/index.mjs';
import { saveThreadSettings } from '../.agents/skills/jobtrail/scripts/followups.mjs';

const urls = {
  liepin:'https://www.liepin.com/job/123.shtml',
  zhaopin:'https://www.zhaopin.com/jobdetail/123.htm',
  boss:'https://www.zhipin.com/job_detail/123.html',
};
const text = '您好，感谢您的邀请。';
const peer = {selector:'.dialog-title', text:'林老师 · 测试企业 · 工程师'};
const last = {selector:'.bubble:not(.system)', direction:'incoming'};
const evidence = '已对照岗位和会话标题确认林老师';
const editor = '.dialog .editor';
const button = '.dialog .primary';
const incoming = {threadId:'local:1', id:'q:1', direction:'incoming', text:'周五方便吗？', jobId:'123'};

function sample(t, platform) {
  const directory = mkdtempSync(join(tmpdir(),'jobtrail-manual-'));
  const db = openStore(DatabaseSync,directory,true);
  t.after(() => { db.close(); rmSync(directory,{recursive:true,force:true}); });
  const owner = {platform,account:'demo'};
  saveActiveAccount(db,{...owner, label:'测试账号',evidence:'测试'});
  savePreferences(db,{roles:['工程师'],locations:['上海'],platforms:[platform]});
  const {id:resumeId}=saveResume(db,directory,{label:'简历',content:'工程经验',facts:['项目']});
  const job = {platform,id:'123',url:urls[platform],title:'工程师',company:'测试企业',description:'开发项目',location:'上海'};
  saveJobs(db,[job]);
  saveMatches(db,[{platform,id:job.id,resumeId,role:job.title,level:'high',strengths:['项目'],reason:'相关',advice:'推荐'}]);
  const input = {...owner,jobId:job.id,authorization:'selected',resumeId};
  const manual = {account:owner.account,jobId:job.id,evidence};
  const action = () => listActions(db,platform,owner.account,[])[0];
  return {db,input,manual,action,owner};
}

// Run the actual DOM readers in a small simulated page. No native session or
// bubble IDs are exposed here, as on the IM pages this path is intended for.
function browser(platform, label, href=urls[platform]) {
  const spec = adapter(platform).spec;
  const el = innerText => ({innerText,getClientRects:()=>[{}],getAttribute:()=>null,querySelectorAll:()=>[]});
  const rows = new Map([
    [spec.identity,[el('测试账号')]], [editor,[el(text)]], [button,[el(label)]],
    [peer.selector,[el(peer.text)]], [last.selector,[el(incoming.text)]],
  ]);
  const document = {title:'测试',body:{innerText:'测试'},
    querySelectorAll: s => s.startsWith('a,button,') ? rows.get(button) : rows.get(s) ?? [],
    querySelector: s => document.querySelectorAll(s)[0] ?? null};
  const clicks = [];
  return { rows, el, clicks, href, document,
    async evaluate(fn,arg) {
      return runInNewContext('('+fn.toString()+')(arg)',{document,location:new URL(this.href),arg});
    },
    async click(selector) { clicks.push(selector); },
  };
}

test('猎聘「聊一聊」按发送计数，仅允许已登记的手动默认招呼点击一次',async t=>{
  const {db,input,manual,action} = sample(t,'liepin');
  const label = '聊一聊';
  const page = browser('liepin',label);
  await assert.rejects(clickReserved(page,db,{id:1,label,manual}),/没有待执行动作/);
  const request = {...input,kind:'contact',control:label,historyEmpty:true,usePlatformGreeting:true};
  assert.throws(()=>reserveAction(db,{...request,authorization:'standing'}),/手动/);
  const {id,actionUid,proceed} = reserveAction(db,request);
  assert.equal(proceed,true);
  const opts = {id,actionUid,label,manual};
  await assert.rejects(clickReserved(page,db,{id,actionUid,label}),/需手动/);
  await assert.rejects(clickReserved(page,db,{...opts,runId:'scheduled'}),/不在本轮/);
  await assert.rejects(clickReserved(page,db,{...opts,label:'发送'}),/授权/);
  page.rows.set(button,[page.el('继续聊')]);
  await assert.rejects(clickReserved(page,db,{...opts,label:'继续聊'}),/授权/);
  page.rows.set(button,[page.el(label),page.el('继续聊')]);
  await assert.rejects(clickReserved(page,db,opts),/已处理/);
  page.rows.set(button,[page.el(label)]);
  page.href=urls.liepin.replace('123','321');
  await assert.rejects(clickReserved(page,db,opts),/岗位链接/);
  assert.equal(page.clicks.length,0);
  page.href=urls.liepin;
  await clickReserved(page,db,opts);
  assert.equal(action().status,'pending');
  assert.equal(action().body.manualCheck.label,label);
  assert.equal(action().body.usePlatformGreeting,true);
  assert.equal(action().body.text,undefined);
  await assert.rejects(clickReserved(page,db,opts),/已尝试/);
  assert.equal(reserveAction(db,request).proceed,false);
  assert.deepEqual(page.clicks,['text="聊一聊"']);
  assert.equal(setting(db,'automationTraffic').sites.liepin.sends,1);
  assert.equal(setting(db,'automationTraffic').sites.liepin.pages,1);
});

test('猎聘指定文案不能点击「聊一聊」，仅在已打开的空会话中核对原文后发送',async t=>{
  const {db,input,manual,action} = sample(t,'liepin');
  const page = browser('liepin','聊一聊');
  const {id,actionUid} = reserveAction(db,{...input,kind:'contact',text,control:'聊一聊',historyEmpty:true});
  const opts = {id,actionUid,label:'发送',manual:{...manual,peer,button,editor,last:{selector:last.selector}}};
  await assert.rejects(clickReserved(page,db,{...opts,label:'聊一聊'}),/授权/);
  page.rows.set(button,[page.el('发送')]);
  await assert.rejects(clickReserved(page,db,opts),/已有聊天/);
  page.rows.delete(last.selector);
  page.rows.set('.source',[{...page.el('查看岗位'),href:urls.liepin.replace('123','321')}]);
  await assert.rejects(clickReserved(page,db,{...opts,manual:{...opts.manual,jobLink:'.source'}}),/岗位链接/);
  await assert.rejects(clickReserved(page,db,{id,actionUid,label:'发送'}),/需手动/);
  page.rows.get(editor)[0].innerText='不同的招呼';
  await assert.rejects(clickReserved(page,db,opts),/原文/);
  page.rows.get(editor)[0].innerText=text;
  await clickReserved(page,db,opts);
  assert.equal(action().status,'pending');
  assert.deepEqual(page.clicks,['loc=css:'+button]);
  await assert.rejects(clickReserved(page,db,opts),/已尝试/);
  finishAction(db,{id,actionUid,status:'verified',threadId:'lp-1',evidence:'我方气泡',eventAt:new Date().toISOString()});
  assert.equal(action().body.target,'lp-1');
});

test('猎聘详情的两个聊一聊只点选中招聘方的按钮，等待期间换人就停止',async t=>{
  const {db,input,manual,action} = sample(t,'liepin');
  const label='聊一聊';
  const page=browser('liepin',label);
  const recruiter='.recruiter-container';
  const selectedButton=recruiter+' a.btn-chat';
  const node=page.el(label);
  page.rows.set(button,[page.el(label),node]);
  page.rows.set(selectedButton,[node]);
  const {id,actionUid}=reserveAction(db,{...input,kind:'contact',control:label,historyEmpty:true,usePlatformGreeting:true});
  await assert.rejects(clickReserved(page,db,{id,actionUid,label,manual}),/重名/);
  const recipient={selector:recruiter,text:'林女士\nHR · 测试企业\n聊一聊'};
  const opts={id,actionUid,label,manual:{...manual,button:selectedButton,peer:recipient}};
  page.rows.set(recruiter,[page.el('顾女士\nHR · 测试企业\n聊一聊')]);
  await assert.rejects(clickReserved(page,db,opts),/标题已变化/);
  assert.equal(action().body.dispatchedAt,undefined);
  page.rows.set(recruiter,[page.el(recipient.text)]);
  await clickReserved(page,db,opts);
  assert.deepEqual(page.clicks,['loc=css:'+selectedButton]);
});

test('智联分栏页只检查选中区域内的岗位和按钮，其他卡片的已投记录不干扰',async t=>{
  const {db,input,manual}=sample(t,'zhaopin');
  const label='同意并投递';
  const page=browser('zhaopin',label,'https://www.zhaopin.com/sou/');
  const link={...page.el('工程师'),href:urls.zhaopin};
  const control=page.rows.get(button)[0];
  const applied=page.el('已投递');
  const scope={...page.el('当前详情'),contains:n=>n===control || n===link,querySelectorAll:()=>[control,applied]};
  page.rows.set('.detail',[scope]);
  page.rows.set('.job-link',[link]);
  const query=page.document.querySelectorAll;
  page.document.querySelectorAll=s=>s.startsWith('a,button,')?[control,applied]:query(s);
  const {id,actionUid}=reserveAction(db,{...input,kind:'apply',onlineResumeVersion:'v1'});
  const opts={id,actionUid,label,manual:{...manual,button,scope:'.detail',jobLink:'.job-link',consent:'仅提交当前简历'}};
  await assert.rejects(clickReserved(page,db,opts),/已处理/);
  scope.querySelectorAll=()=>[control];
  page.rows.set(button,[page.el(label)]);
  await assert.rejects(clickReserved(page,db,opts),/岗位区域/);
  page.rows.set(button,[control]);
  await clickReserved(page,db,opts);
  assert.deepEqual(page.clicks,['loc=css:'+button]);
});

test('智联「同意并投递」只允许现场核实同意范围的单次投递，异常后禁止重新点击',async t=>{
  const {db,input,manual,action} = sample(t,'zhaopin');
  const label='同意并投递';
  const page=browser('zhaopin',label);
  const {id,actionUid}=reserveAction(db,{...input,kind:'apply',onlineResumeVersion:'v1'});
  const opts={id,actionUid,label,manual};
  await assert.rejects(clickReserved(page,db,{id,actionUid,label}),/可用操作/);
  await assert.rejects(clickReserved(page,db,opts),/同意事项/);
  manual.consent='仅提交已选在线简历';
  page.href=urls.zhaopin.replace('123','124');
  await assert.rejects(clickReserved(page,db,opts),/岗位链接/);
  page.href=urls.zhaopin;
  page.click=async selector=>{page.clicks.push(selector); throw new Error('回执超时');};
  await assert.rejects(clickReserved(page,db,opts),/超时/);
  await assert.rejects(clickReserved(page,db,opts),/已尝试/);
  assert.deepEqual(page.clicks,['text="同意并投递"']);
  assert.equal(action().status,'pending');
  assert.equal(action().body.manualCheck.consent,manual.consent);
});

test('BOSS 无预览时仅按明确授权使用平台默认招呼，指定原文不会自动降级',async t=>{
  for (const useDefault of [true,false]) {
    const {db,input,manual,action}=sample(t,'boss');
    const label='立即沟通';
    const page=browser('boss',label);
    const {id,actionUid}=reserveAction(db,{...input,kind:'contact',historyEmpty:true,control:label,
      ...(useDefault?{usePlatformGreeting:true}:{text})});
    const opts={id,actionUid,label,manual};
    if (useDefault) {
      await assert.rejects(clickReserved(page,db,{id,actionUid,label}),/手动/);
      await clickReserved(page,db,opts);
      assert.equal(page.clicks.length,1);
      assert.equal(action().body.text,undefined);
    } else {
      await assert.rejects(clickReserved(page,db,opts),/招呼原文/);
      assert.equal(page.clicks.length,0);
    }
  }
});

for (const platform of ['liepin','zhaopin']) {
  test(platform+' 无原生消息编号时手动核实会话、末条来信和输入框，站点或对象不符不发送',async t=>{
    const {db,owner,action}=sample(t,platform);
    const page=browser(platform,'发送',platform==='zhaopin'?'https://i.zhaopin.com/im':urls.liepin);
    saveMessages(db,[{...owner,...incoming}]);
    const request={...owner,kind:'message',authorization:'selected',threadId:incoming.threadId,
      operation:'reply:'+incoming.id,jobId:incoming.jobId,text};
    const {id,actionUid}=reserveAction(db,request);
    const manual={account:owner.account,threadId:request.threadId,peer,last,evidence,editor,button};
    const send=(overrides={})=>clickReserved(page,db,{id,actionUid,label:'发送',manual:{...manual,...overrides}});
    await assert.rejects(send({account:'other'}),/账号/);
    await assert.rejects(send({threadId:'other'}),/会话/);
    await assert.rejects(send({last:{...last,direction:'outgoing'}}),/方向/);
    await assert.rejects(send({peer:{...peer,text:'另一招聘方'}}),/会话标题/);
    const original=page.href;
    page.href='https://other.invalid/im';
    await assert.rejects(send(),/操作/);
    page.href=original;
    page.rows.get(button).push(page.el('发送'));
    await assert.rejects(send(),/唯一/);
    page.rows.get(button).pop();
    const bubbles=page.rows.get(last.selector);
    bubbles.push(page.el('又有一条来信'));
    await assert.rejects(send(),/末条/);
    bubbles.pop();
    const identity=adapter(platform).spec.identity;
    page.rows.get(identity)[0].innerText='其他账号';
    await assert.rejects(send({identity:'测试账号'}),/账号/);
    page.rows.delete(identity);
    await assert.rejects(send(),/账号/);
    assert.equal(page.clicks.length,0);
    await send({identity:'测试账号'});
    assert.deepEqual(page.clicks,['loc=css:'+button]);
    assert.equal(action().body.manualCheck.evidence,evidence);
    assert.equal(reserveAction(db,request).proceed,false);
  });
}

test('持续授权不能通过手动入口，最新消息缺编号继续只读',async t=>{
  const {db,owner}=sample(t,'zhaopin');
  saveMessages(db,[{...owner,...incoming}]);
  saveGrant(db,{...owner,kind:'reply',enabled:true});
  const {id,actionUid}=reserveAction(db,{...owner,kind:'message',authorization:'standing',threadId:incoming.threadId,
    operation:'reply:'+incoming.id,jobId:incoming.jobId,text});
  const page=browser('zhaopin','发送');
  await assert.rejects(clickReserved(page,db,{id,actionUid,label:'发送',manual:{...owner,threadId:incoming.threadId,
    evidence,peer,last,editor,button}}),/仅手动/);
  await assert.rejects(clickReserved(page,db,{id,actionUid,label:'发送'}),/最新消息/);
  assert.equal(page.clicks.length,0);
});

test('手动复核不覆盖适配器已读出的方向，出现新来信需再次同步',async t=>{
  const {db,owner}=sample(t,'zhaopin');
  saveMessages(db,[{...owner,...incoming}]);
  const page=browser('zhaopin','发送','https://i.zhaopin.com/im');
  const evaluate=page.evaluate.bind(page);
  const latest={direction:'outgoing',text:incoming.text};
  page.evaluate=async(fn,arg)=>fn.name==='readVisibleChat'?{latest,readOnly:true}:evaluate(fn,arg);
  const {id,actionUid}=reserveAction(db,{...owner,kind:'message',authorization:'selected',threadId:incoming.threadId,
    operation:'reply:'+incoming.id,jobId:incoming.jobId,text});
  const opts={id,actionUid,label:'发送',manual:{...owner,threadId:incoming.threadId,evidence,peer,editor,button}};
  await assert.rejects(clickReserved(page,db,opts),/最新消息/);
  latest.direction='incoming';
  saveMessages(db,[{...owner,...incoming,id:'q:2',text:'换个时间吧'}]);
  await assert.rejects(clickReserved(page,db,opts),/新消息/);
  assert.equal(page.clicks.length,0);
});

test('智联能核对末条可见消息时手动回复无需原生编号或自选气泡',async t=>{
  const {db,owner}=sample(t,'zhaopin');
  saveMessages(db,[{...owner,...incoming}]);
  const page=browser('zhaopin','发送','https://i.zhaopin.com/im');
  const pane=page.el(peer.text);
  const contact={...page.el(peer.text),querySelector:s=>page.el(s.includes('name')?'林老师':'工程师')};
  const bubble={...page.el(incoming.text),classList:{contains:s=>s==='im-message__bubble--other'}};
  const item={...page.el(incoming.text),classList:{contains:()=>false},parentElement:{closest:()=>null},
    querySelector:s=>s.includes('bubble')?bubble:null};
  pane.querySelectorAll=()=>[item];
  page.rows.set('.im-session-item.is-active,.im-session-item--active,.im-session-item.active',[contact]);
  page.rows.set('.im-page__main',[pane]);
  const {id,actionUid}=reserveAction(db,{...owner,kind:'message',authorization:'selected',threadId:incoming.threadId,
    operation:'reply:'+incoming.id,jobId:incoming.jobId,text});
  const opts={id,actionUid,label:'发送',manual:{...owner,threadId:incoming.threadId,evidence,peer,editor,button}};
  assert.equal((await adapter('zhaopin').latestMessage(page)).readOnly,true);
  await clickReserved(page,db,opts);
  assert.deepEqual(page.clicks,['loc=css:'+button]);
});

test('手动澄清也不能把已处理的 HR 来信当作最后一条我方消息',async t=>{
  const {db,owner}=sample(t,'boss');
  const target={...owner,jobId:incoming.jobId,threadId:incoming.threadId};
  saveJobProgress(db,[{...target,stage:'talking',checkedAt:new Date().toISOString(),evidence:'会话中'}]);
  saveMessages(db,[{...owner,...incoming}]);
  saveThreadSettings(db,{...target,handledId:incoming.id});
  const page=browser('boss','发送','https://www.zhipin.com/web/geek/chat');
  const {id,actionUid}=reserveAction(db,{...target,kind:'message',authorization:'selected',operation:'clarify:'+incoming.id,text});
  await assert.rejects(clickReserved(page,db,{id,actionUid,label:'发送',manual:{...target,evidence,peer,last,editor,button}}),/我方发信/);
  assert.equal(page.clicks.length,0);
});
