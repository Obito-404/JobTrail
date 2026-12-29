import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  openStore, transaction, saveActiveAccount, savePreferences, saveResume, saveJobs, saveMatches,
  reserveAction, validateDispatch, finishAction, listActions, listHistory, listPipeline,
  saveGrant, saveMessages, saveJobProgress,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { applyReport } from '../.agents/skills/jobtrail/scripts/apply-report.mjs';
import { saveInterview } from '../.agents/skills/jobtrail/scripts/interviews.mjs';
import { saveThreadSettings, setArchived } from '../.agents/skills/jobtrail/scripts/followups.mjs';
import { clickReserved } from '../.agents/skills/jobtrail/scripts/workflows/browser.mjs';

function fixture(t, platform) {
  const dir = mkdtempSync(join(tmpdir(), 'jobtrail-selected-'));
  const db = openStore(DatabaseSync, dir, true);
  t.after(() => { db.close(); rmSync(dir, { recursive:true, force:true }); });
  const account = { platform, account:'demo' };
  saveActiveAccount(db, { ...account, evidence:'模拟账号' });
  savePreferences(db, { roles:['工程师'], locations:['上海'], platforms:[platform] });
  const resume = saveResume(db, dir, { label:'简历', content:'项目开发', facts:['开发经验'] });
  const job = { platform, id:'job', company:'示例企业', title:'工程师', location:'上海', description:'开发项目' };
  saveJobs(db, [job]);
  saveMatches(db, [{ platform, id:job.id, role:job.title, level:'high', strengths:['开发经验'],
    reason:'项目相关', advice:'推荐', resumeId:resume.id }]);
  const request = { ...account, jobId:job.id, resumeId:resume.id, kind:'contact', authorization:'selected',
    control:platform === 'boss' ? '立即沟通' : '聊一聊', historyEmpty:true };
  return { db, dir, account, job, request };
}

function recheck(db, id, changes = {}) {
  const action = listActions(db, null, null, []).find(row => row.id === id).body;
  transaction(db, () => validateDispatch(db, id, { ...action, ...changes }));
  return action;
}

test('猎聘手动开聊需核对原入口和招呼，确认后只记沟通，回执不明或已确认都不能重复开聊', t => {
  const { db, request } = fixture(t, 'liepin');
  request.text = '您好，我做过相关开发项目。';
  const { id, actionUid, proceed } = reserveAction(db, request);
  assert.equal(proceed, true);
  const action = recheck(db, id);
  assert.equal(action.control, '聊一聊');
  assert.equal(action.historyEmpty, true);
  assert.equal(action.text, request.text);
  assert.throws(() => recheck(db, id, { control:'立即沟通' }), /入口/);
  assert.throws(() => recheck(db, id, { historyEmpty:false }), /空会话/);
  const total = () => applyReport(db, { targets:{ liepin:[{ id:'job', actionIds:[id] }] } }).total;
  finishAction(db, { id, actionUid, status:'pending', evidence:'只看到弹窗，未确认发送' });
  assert.equal(total().pending, 1);
  assert.equal(reserveAction(db, request).proceed, false);
  assert.equal(listHistory(db, 'liepin', 'demo', []).length, 0);
  const receipt = { id, actionUid, status:'verified', evidence:'已核实实际发信' };
  assert.throws(() => finishAction(db, receipt), /平台会话 ID/);
  receipt.threadId = 'thread';
  assert.throws(() => finishAction(db, receipt), /实际发信时间/);
  finishAction(db, { ...receipt, eventAt:new Date().toISOString() });
  const [entry] = listHistory(db, 'liepin', 'demo', []);
  assert.equal(entry.kind, 'contact');
  assert.equal(entry.threadId, 'thread');
  assert.equal(entry.jobId, request.jobId);
  assert.equal(total().contactOnly, 1);
  assert.equal(total().sent, 0);
  assert.throws(() => reserveAction(db, request), /已有投递、沟通/);
});

test('猎聘手动开聊不可借用持续授权、错误入口或过期的简历与匹配', t => {
  const { db, dir, request } = fixture(t, 'liepin');
  assert.throws(() => reserveAction(db, request), /首次招呼/);
  request.text = '希望了解岗位';
  for (const changes of [
    { authorization:'standing' }, { runId:'other' }, { control:'立即沟通' }, { historyEmpty:false },
    { resumeId:'old' }, { usePlatformGreeting:true }, { text:'你好，{姓名}' },
  ]) assert.throws(() => reserveAction(db, { ...request, ...changes }));
  assert.throws(() => reserveAction(db, request, 'run'));
  const { id } = reserveAction(db, request);
  saveResume(db, dir, { label:'新版', content:'新简历', facts:['项目管理'] });
  assert.throws(() => recheck(db, id), /简历/);
});

for (const [platform, name] of [['boss','BOSS'], ['liepin','猎聘']]) {
test(name + ' 默认招呼只接受明确的手动选择，不与自定义文案混用，后台环境不能复用手动登记', t => {
  const { db, request, job } = fixture(t, platform);
  assert.throws(() => reserveAction(db, request), /首次招呼/);
  assert.throws(() => reserveAction(db, { ...request, usePlatformGreeting:'true' }), /布尔/);
  request.usePlatformGreeting = true;
  assert.throws(() => reserveAction(db, { ...request, text:'另一个招呼' }), /同时/);
  assert.throws(() => reserveAction(db, { ...request, greetingStyle:'project' }), /同时/);
  assert.throws(() => reserveAction(db, { ...request, variant:'自定义' }), /同时/);
  assert.throws(() => reserveAction(db, { ...request, kind:'apply' }), /手动/);
  assert.throws(() => reserveAction(db, { ...request, kind:'message', threadId:'t', operation:'reply:q' }), /手动/);
  assert.throws(() => reserveAction(db, { ...request, control:platform === 'boss' ? '聊一聊' : '立即沟通' }), /入口/);
  assert.throws(() => reserveAction(db, { ...request, historyEmpty:false }), /空会话/);
  assert.throws(() => reserveAction(db, { ...request, runId:'run' }), /运行 ID/);
  assert.throws(() => reserveAction(db, { ...request, authorization:'standing' }), /手动/);
  assert.throws(() => reserveAction(db, request, 'run'), /手动/);
  const { id } = reserveAction(db, request);
  const action = recheck(db, id);
  assert.equal(action.control, request.control);
  assert.equal(action.usePlatformGreeting, true);
  assert.equal(Object.hasOwn(action, 'text'), false);
  assert.throws(() => recheck(db, id, { text:'不同的招呼' }), /同时/);
  const previous = process.env.JOBTRAIL_RUN_ID;
  try {
    process.env.JOBTRAIL_RUN_ID = 'worker';
    assert.throws(() => reserveAction(db, request), /手动/);
    assert.throws(() => recheck(db, id), /本轮/);
  } finally {
    if (previous == null) delete process.env.JOBTRAIL_RUN_ID;
    else process.env.JOBTRAIL_RUN_ID = previous;
  }
  saveJobs(db, [{ ...job, description:'新岗位要求' }]);
  assert.throws(() => recheck(db, id), /匹配|评估|核实/);
});
}

test('前程无忧和智联不支持平台默认招呼', t => {
  for (const platform of ['51job', 'zhaopin']) {
    const { db, request } = fixture(t, platform);
    assert.throws(() => reserveAction(db, { ...request, usePlatformGreeting:true }), /默认招呼/);
  }
});

for (const alias of [false, true]) {
test('智联手动回复核对' + (alias ? '旧会话链接中的' : '原生会话的') + ' sessionId，切换会话后即使同名同文也不发送', async t => {
  const { db, account, job } = fixture(t, 'zhaopin');
  const original = 'a'.repeat(32);
  const target = { ...account, jobId:job.id, threadId:alias ? 'local-alias' : original,
    ...(alias ? {threadUrl:'https://i.zhaopin.com/im?sessionId=' + original} : {}) };
  const latest = { direction:'incoming', text:'方便聊聊吗？' };
  saveMessages(db, [{ ...target, ...latest, id:'question' }]);
  const text = '您好，方便的。';
  const { id, actionUid } = reserveAction(db, { ...target, kind:'message', operation:'reply:question', authorization:'selected', text });
  const peer = { selector:'.title', text:'示例企业 · 工程师' };
  const manual = { ...target, peer, evidence:'已核对联系人、岗位和原会话' };
  const clicks = [];
  let sessionId = 'b'.repeat(32);
  const page = {
    evaluate: async fn => {
      if (fn.name === 'readControls') return ['发送'];
      if (fn.name === 'readThreadMessage') return null;
      if (fn.name === 'readVisibleChat') return { latest, readOnly:true };
      if (fn.name === 'currentPage' || fn.name === 'readSelection') {
        return { href:'https://i.zhaopin.com/im?sessionId=' + sessionId, identity:account.account, peer:peer.text, text };
      }
      throw new Error('未知模拟页面读取器 ' + fn.name);
    },
    click: async selector => { clicks.push(selector); },
  };
  const send = () => clickReserved(page, db, { id, actionUid, label:'发送', manual });
  await assert.rejects(send(), /智联已切换会话/);
  assert.deepEqual(clicks, []);
  assert.equal(listActions(db, account.platform, account.account, [job.id])[0].body.dispatchedAt, undefined);
  sessionId = original;
  await send();
  assert.deepEqual(clicks, ['text="发送"']);
});
}

function cancelledInterview(t) {
  const { db, account, job } = fixture(t, 'boss');
  const target = { ...account, threadId:'thread', jobId:job.id };
  const incoming = { ...target, id:'question', direction:'incoming', text:'是否方便参加面试？' };
  saveMessages(db, [incoming]);
  const interview = saveInterview(db, { status:'cancelled' }, { ...target, company:job.company, title:job.title });
  const reply = { ...target, kind:'message', operation:'reply:question', authorization:'selected', text:'感谢邀请，暂不参加。' };
  return { db, account, target, incoming, interview, reply };
}

test('已取消的面试不自动回复，手动指定可回复对应 HR 最新来信，停止跟进仍然有效', async t => {
  const { db, account, target, reply, incoming } = cancelledInterview(t);
  saveGrant(db, { ...account, kind:'reply', enabled:true });
  assert.throws(() => reserveAction(db, { ...reply, authorization:'standing' }), /最新 HR/);
  assert.throws(() => reserveAction(db, { ...reply, automationRunId:'unexpected' }), /运行 ID/);
  saveThreadSettings(db, { ...target, stopped:true });
  const [row] = listPipeline(db, 'boss', 'demo', [], { includeUnlinked:true });
  assert.equal(row.needsReply, false);
  assert.equal(row.followupReady, false);
  const { id, actionUid } = reserveAction(db, reply);
  assert.throws(() => recheck(db, id, { jobId:'other' }), /最新 HR/);
  assert.throws(() => recheck(db, id, { jobId:undefined }), /最新 HR/);
  let clicks = 0;
  const page = {
    evaluate: async fn => {
      if (fn.name === 'readControls') return ['发送'];
      if (fn.name === 'readBossMessage') return incoming;
      if (fn.name === 'currentPage') return { identity:'demo', href:'https://www.zhipin.com/web/geek/chat', text:reply.text };
      throw new Error('未知模拟页面读取器 ' + fn.name);
    },
    click: async () => { clicks++; },
  };
  await clickReserved(page, db, { id, actionUid, label:'发送' });
  assert.equal(clicks, 1);
  finishAction(db, { id, actionUid, status:'verified', evidence:'已核实消息' });
  assert.equal(reserveAction(db, reply).proceed, false);
});

test('取消面试后的手动回复仍需未处理、未归档、唯一关联的最新 HR 来信', t => {
  const checkedAt = new Date().toISOString();
  const changes = [
    ({db,target,incoming}) => saveThreadSettings(db, { ...target, handledId:incoming.id }),
    ({db,target}) => saveThreadSettings(db, { ...target, checkedAt, needsReply:false, evidence:'无需回复' }),
    ({db,target}) => setArchived(db, target, true),
    ({db,target}) => saveJobProgress(db, [{ ...target, stage:'rejected', checkedAt, evidence:'已拒绝' }]),
    ({db,incoming}) => saveMessages(db, [{ ...incoming, id:'new' }]),
    ({db,incoming}) => saveMessages(db, [{ ...incoming, id:'sent', direction:'outgoing' }]),
    ({db,target}) => saveJobProgress(db, [{ ...target, jobId:'other', stage:'talking', checkedAt, evidence:'另一岗位' }]),
    ({db,interview}) => saveInterview(db, { ...interview, status:'expired' }),
  ];
  for (const change of changes) {
    const sample = cancelledInterview(t);
    const { id } = reserveAction(sample.db, sample.reply);
    change(sample);
    assert.throws(() => recheck(sample.db, id), /最新 HR/);
  }
});
