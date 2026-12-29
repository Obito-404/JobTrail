import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  openStore, saveActiveAccount, savePreferences, saveResume, saveJobs, saveMatches, saveGrant,
  reserveAction, listActions, finishAction, readProfile, setting, transaction, validateDispatch,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { manualApplyGrant, saveManualApply } from '../.agents/skills/jobtrail/scripts/profile.mjs';
import { saveRoundReport } from '../.agents/skills/jobtrail/scripts/round-reports.mjs';
import { clickReserved } from '../.agents/skills/jobtrail/scripts/workflows/browser.mjs';
import { readDashboardProfile, saveDashboardProfile } from '../dashboard/profile-service.mjs';

const account = { platform:'zhaopin', account:'demo' };
const url = 'https://www.zhaopin.com/jobdetail/abc.htm';

function fixture(t, preferences = {}, changes = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jobtrail-direct-'));
  const db = openStore(DatabaseSync, dir, true);
  t.after(() => { db.close(); rmSync(dir, { recursive:true, force:true }); });
  saveActiveAccount(db, { ...account, evidence:'模拟账号' });
  savePreferences(db, { platforms:[account.platform], locations:['上海'], roles:['工程师'], ...preferences });
  const {id:resumeId} = saveResume(db, dir, { label:'测试简历', content:'工程开发', facts:['开发经验'] });
  const job = { platform:account.platform, id:'abc', title:'工程师', company:'测试企业', description:'开发项目',
    location:'上海', monthlyMinCny:12000, url, ...changes };
  saveJobs(db, [job]);
  const match = level => saveMatches(db, [{ platform:job.platform, id:job.id, role:job.title, level, resumeId,
    strengths:['开发经验'], reason:'工程项目', advice:'核对项目' }]);
  const request = { ...account, kind:'apply', authorization:'standing', manualApply:true, jobId:job.id,
    resumeId, onlineResumeVersion:'v1', matchedRole:'工程师', matchEvidence:'有相应项目经验' };
  const action = () => listActions(db, account.platform, account.account, [])[0];
  return { db, dir, job, match, request, action };
}

function fakePage(controls=['申请职位']) {
  return {
    clicks:[],
    evaluate:async fn => fn.name === 'readControls' ? controls : { href:url, identity:account.account },
    async click(selector) { this.clicks.push(selector); },
  };
}

test('手动搜岗直接投递独立于持续代投，未启用时不能回退，启用后不额外授予持续权限', t => {
  const {db,match,request} = fixture(t);
  match('high');
  saveGrant(db, { ...account, kind:'apply', enabled:true });
  assert.throws(() => reserveAction(db, request), /直接投递授权/);
  for (const mode of ['ask','skip']) {
    saveManualApply(db, mode);
    assert.throws(() => reserveAction(db, request), /直接投递授权/);
  }
  const { manualApply, ...ordinary } = request;
  const original = reserveAction(db, ordinary);
  assert.equal(original.proceed, true);
  finishAction(db, { id:original.id, actionUid:original.actionUid, status:'failed', evidence:'模拟未发送' });
  saveGrant(db, { ...account, kind:'apply', enabled:false });
  saveManualApply(db, 'direct');
  assert.throws(() => reserveAction(db, ordinary), /持续投递授权/);
  saveActiveAccount(db, { ...account, account:'other', evidence:'换号' });
  assert.throws(() => reserveAction(db, { ...request, account:'other' }), /直接投递授权/);
});

test('直投缺少基础偏好时看板和档案保留账号授权并说明暂停原因，补齐只恢复原账号', t => {
  const {db,dir,match,request} = fixture(t);
  const update = preferences => saveDashboardProfile(dir, { preferences, versions:readDashboardProfile(dir).versions });
  const grant = () => manualApplyGrant(db, account.platform, account.account);
  const scope = { roles:['工程师'], locations:['上海'] };
  const direct = saveManualApply(db, 'direct');
  const revision = grant().revision;
  match('high');
  for (const [changes, pausedReason] of [
    [{ locations:[] }, '缺少工作地点'],
    [{ roles:[], locations:[] }, '缺少求职方向和工作地点'],
    [{ locations:scope.locations }, '缺少求职方向'],
  ]) {
    const view = update(changes);
    assert.equal(view.manualApplyPausedReason, pausedReason);
    assert.equal(view.manualApplyAccounts[0].authorized, true);
    assert.deepEqual(readProfile(db, scope, {brief:true}).manualApply, { ...direct, pausedReason });
    assert.equal(grant(), null);
    assert.throws(() => reserveAction(db, { ...request, override:scope }), new RegExp('直投暂停，' + pausedReason));
  }
  saveActiveAccount(db, { platform:'boss', account:'new', evidence:'新增账号' });
  const restored = update({ roles:scope.roles, platforms:[account.platform,'boss'] });
  assert.equal(restored.manualApplyPausedReason, null);
  assert.equal(restored.manualApplyAccounts.find(a => a.platform === 'boss').authorized, false);
  assert.deepEqual(readProfile(db).manualApply, direct);
  assert.equal(grant().revision, revision);
  assert.equal(manualApplyGrant(db, 'boss', 'new'), null);
  const hidden = update({platforms:['boss']});
  assert.equal(hidden.manualApplyAccounts.find(a => a.platform === account.platform).authorized, true);
  assert.deepEqual(readProfile(db).manualApply.platforms, []);
  assert.equal(grant(), null);
  update({platforms:[account.platform]});
  assert.equal(grant().revision, revision);
  for (const mode of ['ask','skip']) {
    const off = update({ manualApply:mode, roles:[] });
    assert.equal(off.manualApplyPausedReason, null);
    assert.deepEqual(readProfile(db).manualApply, {mode,platforms:[]});
    assert.equal(grant(), null);
  }
});

test('手动搜岗直接投递禁止混用手动单条确认、运行 ID、伪造版本或其他发送动作', t => {
  const {db,match,request,action} = fixture(t);
  match('high');
  saveManualApply(db, 'direct');
  const grant = manualApplyGrant(db, account.platform, account.account);
  for (const changes of [
    {manualApply:'true'}, {manualApply:1}, {manualApply:null}, {manualApplyRevision:grant.revision},
    {authorization:'selected'}, {runId:'task'}, {automationRunId:'task'}, {runId:''},
    {kind:'contact',control:'立即沟通',historyEmpty:true,text:'您好'},
    {kind:'message',threadId:'thread',operation:'reply:1',text:'您好'},
    {manual:{consent:'额外同意'}}, {manualCheck:{}}, {consent:'额外同意'}, {usePlatformGreeting:true},
    {matchEvidence:''}, {matchedRole:'其他方向'},
  ]) assert.throws(() => reserveAction(db, { ...request, ...changes }));
  assert.throws(() => reserveAction(db, request, 'task'), /运行 ID/);
  const previous = process.env.JOBTRAIL_RUN_ID;
  try {
    process.env.JOBTRAIL_RUN_ID = 'task';
    assert.throws(() => reserveAction(db, request), /运行 ID/);
  } finally {
    if (previous === undefined) delete process.env.JOBTRAIL_RUN_ID;
    else process.env.JOBTRAIL_RUN_ID = previous;
  }
  assert.equal(action(), undefined);
});

test('仅用当前岗位正文和有效中高匹配直接投递，已放行待核实类别不能代替实质评估', t => {
  const {db,dir,job,match,request} = fixture(t, { allowReviewCategories:['岗位匹配'] }, { description:'  ' });
  saveManualApply(db, 'direct');
  match('high');
  assert.throws(() => reserveAction(db, request), /岗位正文/);
  saveJobs(db, [{ ...job, description:'真实项目要求' }]);
  assert.throws(() => reserveAction(db, request), /重新评估/);
  for (const level of ['review','low']) {
    match(level);
    assert.throws(() => reserveAction(db, request), /中高匹配|不符合/);
  }
  match('high');
  const updated = saveResume(db, dir, { label:'新版', content:'项目管理', facts:['管理经验'] });
  assert.throws(() => reserveAction(db, { ...request, resumeId:updated.id }), /重新评估/);
});

test('只有搜索报告的符合结论不能冒充已保存的简历匹配', t => {
  const {db,request,job} = fixture(t);
  saveManualApply(db, 'direct');
  assert.throws(() => reserveAction(db, request), /中高匹配/);
  saveRoundReport(db, 'search', { roundId:'assessment', observed:{zhaopin:[job.id]},
    receipts:[{...account,id:job.id,wasNew:false}],
    assessments:[{platform:job.platform,id:job.id,status:'matched',reason:'按本轮条件匹配'}] });
  assert.throws(() => reserveAction(db, request), /中高匹配/);
});

test('重新评估为高匹配不能清除搜索时已投递的记录', t => {
  const {db,request,job,match} = fixture(t);
  saveManualApply(db, 'direct');
  saveRoundReport(db, 'search', { roundId:'history', observed:{zhaopin:[job.id]},
    receipts:[{...account,id:job.id,wasNew:false}],
    assessments:[{platform:job.platform,id:job.id,status:'already',reason:'页面已显示已申请'}] });
  match('high');
  assert.throws(() => reserveAction(db, request), /已处理/);
});

test('本轮筛选和已保存条件同时生效，不能用覆盖绕开薪资或待核实限制', t => {
  const {db,match,request} = fixture(t, { monthlyMinCny:15000 });
  saveManualApply(db, 'direct');
  match('high');
  assert.throws(() => reserveAction(db, { ...request, override:{ monthlyMinCny:0 } }), /授权范围/);
  savePreferences(db, { monthlyMinCny:10000, schedule:{accepted:['double_weekend']} });
  match('high');
  assert.throws(() => reserveAction(db, { ...request, override:{ allowReviewCategories:['作息'] } }), /授权范围/);
  savePreferences(db, { allowReviewCategories:['作息'] });
  match('high');
  assert.throws(() => reserveAction(db, { ...request, override:{ monthlyMinCny:15000 } }), /不符合/);
  assert.throws(() => reserveAction(db, { ...request, override:{ allowReviewCategories:[] } }), /作息/);
  assert.equal(reserveAction(db, { ...request, override:{ monthlyMinCny:11000 } }).proceed, true);
});

test('已有中高匹配时须放行全部未知类别，历史投递待核实仍阻止提交', t => {
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const {db,match,request,job,action} = fixture(t, {
    schedule:{accepted:['double_weekend']}, allowReviewCategories:['作息','公司条件'],
  });
  saveManualApply(db, 'direct');
  match('medium');
  function review(category) {
    t.mock.timers.tick(10);
    saveRoundReport(db, 'search', { roundId:category, observed:{zhaopin:[job.id]},
      receipts:[{...account,id:job.id,wasNew:false}],
      assessments:[{platform:job.platform,id:job.id,status:'review',reason:'需要核实',reviewCategories:[category]}] });
  }
  review('学历');
  assert.throws(() => reserveAction(db, request), /学历/);
  review('公司条件');
  const {id} = reserveAction(db, request);
  assert.deepEqual(action().body.acceptedReviewCategories, ['作息','公司条件']);
  review('投递状态');
  assert.throws(() => transaction(db, () => validateDispatch(db, id, action().body)), /投递状态/);
});

test('直接投递使用严格点击入口，额外同意、手动核对、重复投递均不可执行', async t => {
  const {db,match,request,action} = fixture(t);
  saveManualApply(db, 'direct');
  match('high');
  const {id,actionUid,proceed} = reserveAction(db, request);
  assert.equal(proceed, true);
  const row = action().body;
  assert.equal(row.manualApply, true);
  assert.equal(row.manualApplyRevision, manualApplyGrant(db, account.platform, account.account).revision);
  assert.equal(row.automationRunId, undefined);
  assert.throws(() => transaction(db, () => validateDispatch(db, id, { ...row, manualApplyRevision:'other' })), /授权/);
  const page = fakePage();
  const opts = {id,actionUid,label:'申请职位'};
  await assert.rejects(clickReserved(page, db, { ...opts, manual:{ ...account, jobId:'abc', evidence:'测试' } }), /仅手动/);
  await assert.rejects(clickReserved(page, db, { id, actionUid, label:'同意并投递' }), /操作/);
  const mixed = fakePage(['申请职位','同意并投递']);
  await assert.rejects(clickReserved(mixed, db, opts), /额外同意/);
  assert.equal(mixed.clicks.length, 0);
  assert.equal(action().body.dispatchedAt, undefined);
  await clickReserved(page, db, opts);
  await assert.rejects(clickReserved(page, db, opts), /已尝试/);
  assert.deepEqual(page.clicks, ['text="申请职位"']);
  assert.equal(action().status, 'pending');
  assert.equal(reserveAction(db, request).proceed, false);
  assert.equal(setting(db,'automationTraffic').sites.zhaopin.sends, 1);
});

test('临近派发时重新核对授权版本、岗位匹配和偏好，撤销后重新授权不会复活旧登记', async t => {
  for (const change of ['revoke','renew','job','filter','pause']) {
    const {db,match,request,job,action} = fixture(t);
    saveManualApply(db, 'direct');
    saveGrant(db, { ...account, kind:'apply', enabled:true });
    match('medium');
    const {id,actionUid} = reserveAction(db, request);
    if (change === 'job') saveJobs(db, [{ ...job, description:'职责已变化' }]);
    else if (change === 'filter') savePreferences(db, { monthlyMinCny:18000 });
    else if (change === 'pause') savePreferences(db, { locations:[] });
    else {
      saveManualApply(db, 'skip');
      if (change === 'renew') saveManualApply(db, 'direct');
    }
    const page = fakePage();
    await assert.rejects(clickReserved(page, db, { id, actionUid, label:'申请职位' }), /授权|重新评估|不符合/);
    assert.equal(page.clicks.length, 0);
    assert.equal(action().status, 'failed');
  }
});
