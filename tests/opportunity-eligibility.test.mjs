import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import {
  openStore, saveActiveAccount, savePreferences, saveManualApply, saveResume, saveJobs, saveMatches,
  listActions, listJobs, reserveAction, transaction, validateDispatch,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { listOpportunities } from '../.agents/skills/jobtrail/scripts/lifecycle.mjs';
import { saveFavorite } from '../.agents/skills/jobtrail/scripts/listings.mjs';
import { saveRoundReport } from '../.agents/skills/jobtrail/scripts/round-reports.mjs';
import { saveSearchBatch } from '../.agents/skills/jobtrail/scripts/search-batch.mjs';
import { readDashboardProfile, saveDashboardProfile } from '../dashboard/profile-service.mjs';
import { readSnapshot } from '../dashboard/snapshot.mjs';

const window = {};
runInNewContext(readFileSync(new URL('../dashboard/selection.js', import.meta.url), 'utf8'), { window });
const { datedJobs } = window.JobTrailJobDates;
const account = { platform:'zhaopin', account:'demo' };
const job = { platform:account.platform, id:'abc', title:'工程师', company:'测试企业',
  location:'上海', description:'软件开发', monthlyMinCny:12000 };

function fixture(t, preferences = {}) {
  t.mock.timers.enable({apis:['Date'], now:Date.parse('2026-01-01T04:00:00Z')});
  const directory = mkdtempSync(join(tmpdir(), 'jobtrail-opportunity-'));
  const db = openStore(DatabaseSync, directory, true);
  t.after(() => { db.close(); rmSync(directory, {recursive:true, force:true}); });
  saveActiveAccount(db, { ...account, evidence:'测试账号' });
  savePreferences(db, { platforms:[account.platform], roles:[job.title], locations:[job.location], ...preferences });
  saveManualApply(db, 'direct');
  const {id:resumeId} = saveResume(db, directory, { label:'测试简历', content:'开发经历', facts:['开发经验'] });
  saveJobs(db, [job]);
  function match() {
    t.mock.timers.tick(10);
    saveMatches(db, [{ ...job, role:job.title, level:'medium', resumeId, strengths:['软件开发'], reason:'相符', advice:'关注' }]);
  }
  function report(roundId, status, reviewCategories, revision = 1, reason = '本轮核对') {
    t.mock.timers.tick(10);
    saveRoundReport(db, 'search', { roundId, revision, observed:{zhaopin:[job.id]},
      receipts:[{...account,id:job.id,wasNew:false}],
      assessments:[{platform:job.platform,id:job.id,status,reason,reviewCategories}] });
  }
  function check(phase, categories = [], allowed = false) {
    const snapshot = readSnapshot(directory);
    const [card] = snapshot.workplaceJobs;
    const [view] = datedJobs([card], {allowReviewCategories:snapshot.allowReviewCategories});
    const [row] = listOpportunities(db, []).rows;
    assert.equal(row.phase, phase);
    assert.equal(card.lifecycle.phase, phase);
    for (const item of [row, card, view]) assert.deepEqual([...item.reviewCategories], categories);
    for (const item of [card, view]) assert.equal(item.reviewAllowed, allowed);
    return card;
  }
  const reserve = () => reserveAction(db, { ...account, kind:'apply', authorization:'standing', manualApply:true,
    jobId:job.id, resumeId, onlineResumeVersion:'v1', matchedRole:job.title, matchEvidence:'有软件开发经历' });
  return { db, directory, resumeId, match, report, check, reserve };
}

const strictBounds = {
  monthlyMinCny:10000, monthlyMaxCny:20000, companySize:{mode:'require',minEmployees:100,maxEmployees:9999},
  allowReviewCategories:['薪资','公司条件','作息'],
};
const crossing = {minEmployees:50,maxEmployees:150};

test('硬条件独立重算，满足新门槛的岗位复用分析，投递前再次检查最新门槛', t => {
  const {db,match,check,reserve}=fixture(t,{monthlyMinCny:10000});
  const read=()=>listJobs(db,job.platform,{},[job.id])[0];
  match();
  const original=read().match;
  t.mock.timers.tick(1000);
  savePreferences(db,{monthlyMinCny:11000});
  check('ready');
  const sparse=saveSearchBatch(db,{...account,jobs:[{id:job.id,title:job.title,company:job.company}]});
  assert.deepEqual(sparse.detailIds,[job.id]);
  const batch=saveSearchBatch(db,{...account,jobs:[job]});
  assert.deepEqual(batch.detailIds,[]);
  assert.equal(batch.reused[0].status,'matched');
  const report=saveRoundReport(db,'search',{roundId:'reuse',observed:{zhaopin:[job.id]},receipts:batch.receipts});
  assert.equal(report.total.final.matched,1);
  assert.deepEqual(read().match,original);
  savePreferences(db,{monthlyMinCny:13000});
  assert.equal(read().matchStale,false);
  assert.equal(read().screen.status,'excluded');
  assert.equal(saveSearchBatch(db,{...account,jobs:[job]}).reused.length,0);
  assert.throws(reserve,/薪资下限不足/);
  savePreferences(db,{monthlyMinCny:10500});
  const {id}=reserve();
  const [{body}]=listActions(db,job.platform,account.account,[job.id]);
  savePreferences(db,{monthlyMinCny:13000});
  assert.throws(()=>transaction(db,()=>validateDispatch(db,id,body)),/薪资下限不足/);
});

test('语义条件、岗位事实或分析时效变化会停止复用，旧版与非正向结论仍严格检查',t=>{
  const {db,match,resumeId}=fixture(t,{monthlyMinCny:10000});
  const read=()=>listJobs(db,job.platform,{},[job.id])[0];
  match();
  for (const change of [{roles:['产品经理']},{required:['带团队']},{preferred:['会日语']}]) {
    assert.equal(listJobs(db,job.platform,change,[job.id])[0].matchStale,true);
  }
  saveJobs(db,[{...job,workScheduleEvidence:'周末双休',workSchedule:'double_weekend'}]);
  assert.equal(read().matchStale,true);
  match();
  t.mock.timers.tick(24*60*60_000);
  assert.deepEqual(saveSearchBatch(db,{...account,jobs:[job]}).detailIds,[job.id]);
  match();
  db.prepare("UPDATE jobs SET body=json_remove(body,'$.match.contentBasis') WHERE job_id=?").run(job.id);
  assert.equal(read().matchStale,false);
  savePreferences(db,{monthlyMinCny:11000});
  assert.equal(read().matchStale,true);
  for (const level of ['review','low']) {
    saveMatches(db,[{...job,role:job.title,level,resumeId,strengths:[],reason:'需进一步核实',advice:'暂缓'}]);
    assert.equal(read().matchStale,false);
    savePreferences(db,{monthlyMinCny:level==='review'?10000:11000});
    assert.equal(read().matchStale,true);
  }
});

test('改筛选条件不覆盖已有投递或待核实记录，公司人数跨界仍须拦截',t=>{
  const {db,match,report,reserve}=fixture(t,{monthlyMinCny:10000});
  saveJobs(db,[{...job,companySize:crossing}]);
  match();
  savePreferences(db,strictBounds);
  assert.equal(listOpportunities(db,[]).counts.ready,0);
  assert.throws(reserve,/公司人数/);
  savePreferences(db,{companySize:null});
  report('uncertain','review',['投递状态']);
  savePreferences(db,{monthlyMinCny:11000});
  assert.equal(listOpportunities(db,[]).counts.ready,0);
  assert.throws(reserve,/投递状态|核实/);
  report('already','already');
  savePreferences(db,{monthlyMinCny:10000});
  assert.throws(reserve,/已处理|已有|核对/);
});

test('人数跨界不能被公司条件放行，列表、缓存、报告、机会池和投递登记一致', t => {
  const {db,match,check,reserve,resumeId} = fixture(t, strictBounds);
  const pending = { ...job,companySize:crossing };
  const first = saveSearchBatch(db,{...account,jobs:[pending]});
  const [receipt] = first.receipts;
  assert.equal(receipt.check.initial,'review');
  assert.equal(receipt.check.reviewAllowed,false);
  assert.deepEqual(first.detailIds,[job.id]);
  match();
  // A refresh can omit the size that was verified on the detail page.
  const cached = saveSearchBatch(db,{...account,jobs:[job]});
  assert.equal(cached.receipts[0].check.status,'cached');
  assert.equal(cached.receipts[0].check.reviewAllowed,false);
  const report = saveRoundReport(db,'search',{roundId:'size',observed:{zhaopin:[job.id]},receipts:cached.receipts});
  assert.equal(report.total.final.review,1);
  assert.deepEqual(report.platforms[0].reviewAllowedIds,[]);
  const card = check('assess',['公司条件']);
  assert.match(card.reasons.join(' '),/公司人数/);
  const [day] = datedJobs([card],{dateFrom:card.searchHistory[0].date,allowReviewCategories:['公司条件']});
  assert.equal(day.reviewAllowed,false);
  assert.throws(reserve,/仍需核实.*公司人数/);
  const selected = {...account,kind:'apply',authorization:'selected',jobId:job.id,resumeId,onlineResumeVersion:'v1'};
  assert.throws(()=>reserveAction(db,selected),/仍需核实.*公司人数/);
  // A later detail can resolve the range without changing stored preferences.
  saveJobs(db,[{...job,companySize:{minEmployees:100,maxEmployees:150}}]);
  match();
  check('ready');
  assert.equal(reserve().proceed,true);
});

test('列表未披露人数，详情补为跨界后须阻断报告放行和已登记的发送', t => {
  const {db,match,check,reserve} = fixture(t, strictBounds);
  const batch = saveSearchBatch(db,{...account,jobs:[job]});
  match();
  check('ready',['公司条件'],true);
  const {id} = reserve();
  const [{body}] = listActions(db,account.platform,account.account,[]);
  saveJobs(db,[{...job,companySize:{minEmployees:5000,maxEmployees:10000}}]);
  const report = saveRoundReport(db,'search',{roundId:'detail',observed:{zhaopin:[job.id]},receipts:batch.receipts});
  assert.equal(report.total.reviewAllowed,0);
  assert.throws(()=>transaction(db,()=>validateDispatch(db,id,body)),/公司人数/);
});

test('旧的中高匹配或本轮匹配不能放行招聘起薪不足的岗位', t => {
  const {db,directory,match,report,reserve} = fixture(t, strictBounds);
  saveJobs(db,[{...job,monthlyMinCny:6000,salaryLabel:'6千-1万',companySize:crossing}]);
  match();
  report('old-result','matched');
  const [card] = readSnapshot(directory).workplaceJobs;
  assert.equal(card.status,'excluded');
  assert.equal(card.reviewAllowed,false);
  assert.equal(listOpportunities(db,[]).counts.ready,0);
  assert.throws(reserve,/薪资下限不足/);
});

test('jobs、favorites 与机会池读取相同的最新缺项，并隔离换号前的评估', t => {
  const {db,directory,match,report,check} = fixture(t);
  const script = fileURLToPath(new URL('../.agents/skills/jobtrail/scripts/jobs.mjs', import.meta.url));
  const read = (command, ...args) => JSON.parse(execFileSync(process.execPath,
    ['--disable-warning=ExperimentalWarning', script, command, '--data-dir', directory, ...args],
    {encoding:'utf8', windowsHide:true}))[0].applicationCheck;
  saveFavorite(db, {platform:job.platform,id:job.id,favorite:true});
  match();
  report('later', 'review', ['公司条件']);
  check('assess', ['公司条件']);
  const detail = read('jobs','--platform',job.platform,'--job',job.id);
  assert.equal(detail.allowed, false);
  assert.deepEqual(detail.reviewCategories, ['公司条件']);
  assert.deepEqual(read('favorites'), detail);
  report('handled', 'already');
  assert.equal(read('jobs').status, 'already');
  assert.equal(read('favorites').allowed, false);
  saveActiveAccount(db, {platform:job.platform,account:'other',evidence:'新账号'});
  check('ready');
  assert.equal(read('jobs').status, 'matched');
});

test('机会池、看板和直投按相同的当前匹配与最新缺项判断，发送前仍复查', t => {
  const {db,match,report,check,reserve} = fixture(t, {
    schedule:{accepted:['double_weekend']}, allowReviewCategories:['作息','公司条件'],
  });
  match();
  check('ready', ['作息'], true);
  report('education', 'review', ['学历']);
  check('assess', ['作息','学历']);
  assert.throws(reserve, /学历/);
  report('history', 'review', ['投递状态']);
  match();
  check('verify', ['作息','投递状态']);
  assert.throws(reserve, /投递状态/);
  report('company', 'review', ['公司条件'], 1, '公司人数待核实 demo@example.org');
  const card = check('ready', ['作息','公司条件'], true);
  const [view] = datedJobs([card], {});
  assert.equal(view.assessment.reason, '公司人数待核实 [邮箱]');
  assert.equal(view.fitReason, view.assessment.reason);
  const {id,proceed} = reserve();
  assert.equal(proceed, true);
  const [{body}] = listActions(db, account.platform, account.account, []);
  assert.deepEqual(body.acceptedReviewCategories, ['作息','公司条件']);
  report('changed', 'review', ['学历']);
  assert.throws(() => transaction(db, () => validateDispatch(db, id, body)), /学历/);
});

test('同天再次搜索显示已处理时，机会池和直投均要求核对，日期统计保留原有匹配', t => {
  const {match,report,check,reserve} = fixture(t);
  match();
  report('found', 'matched');
  report('handled', 'already');
  const card = check('verify');
  assert.throws(reserve, /已处理/);
  const [historical] = datedJobs([card], {dateFrom:card.searchHistory[0].date});
  assert.equal(historical.assessment.status, 'matched');
});

test('已处理的搜索记录不会因允许缺项而显示可投', t => {
  const {match,report,check,reserve} = fixture(t, {
    schedule:{accepted:['double_weekend']}, allowReviewCategories:['作息'],
  });
  match();
  report('handled', 'already');
  const card = check('verify', ['作息']);
  assert.equal(card.lifecycle.assessment, 'already');
  assert.throws(reserve, /已处理/);
});

test('跨天补正的历史报告以最新版本参与当前决策，同时保留按天查看的结论', t => {
  const {match,report,check,reserve} = fixture(t);
  match();
  report('first', 'matched');
  t.mock.timers.tick(86400000);
  report('second', 'matched');
  report('first', 'review', ['学历'], 2);
  const card = check('assess', ['学历']);
  assert.throws(reserve, /学历/);
  const [historical] = datedJobs([card], {dateFrom:card.searchHistory.at(-1).date});
  assert.equal(historical.assessment.status, 'matched');
});

test('仅有本轮匹配或空白岗位正文时，机会池和直投都要求补全', t => {
  const {db,match,report,check,reserve} = fixture(t);
  report('first', 'matched');
  check('assess');
  assert.throws(reserve, /中高匹配/);
  saveJobs(db, [{ ...job, description:'  ' }]);
  match();
  check('assess');
  assert.equal(listOpportunities(db, []).rows[0].hasDetail, false);
  assert.throws(reserve, /岗位正文/);
});

test('只修改允许缺项时保留简历匹配，立即按新范围放行或拦截', t => {
  const {db,directory,match,report,check,reserve} = fixture(t, {allowReviewCategories:['作息']});
  const save = allowReviewCategories => saveDashboardProfile(directory, {
    preferences:{allowReviewCategories}, versions:readDashboardProfile(directory).versions,
  });
  match();
  const before = check('ready').matchAt;
  save(['薪资']);
  assert.equal(check('ready').matchAt, before);
  report('more', 'review', ['薪资','公司条件']);
  const categories = ['薪资','公司条件'];
  check('assess', categories);
  assert.throws(reserve, /公司条件/);
  save(categories);
  assert.equal(check('ready', categories, true).matchAt, before);
  const {id,proceed} = reserve();
  assert.equal(proceed, true);
  const [{body}] = listActions(db,account.platform,account.account,[]);
  savePreferences(db, {allowReviewCategories:[]});
  assert.throws(() => transaction(db, () => validateDispatch(db,id,body)), /薪资/);
});

test('再搜到同一岗位时，列表缓存和批次回执不能覆盖后来的核对结果', t => {
  const {db,match,report,check,reserve} = fixture(t, {
    schedule:{accepted:['double_weekend']}, allowReviewCategories:['作息'],
  });
  const collect = () => saveSearchBatch(db, {...account, jobs:[{id:job.id,title:job.title,company:job.company}]});
  function submit(roundId, batch, assessments) {
    t.mock.timers.tick(10);
    return saveRoundReport(db, 'search', {roundId,observed:{zhaopin:[job.id]},receipts:batch.receipts,assessments});
  }
  match();
  const earlier = collect();
  assert.equal(earlier.reused[0].status, 'matched');
  report('company', 'review', ['公司条件']);
  submit('late', earlier, earlier.reused);
  check('assess',['作息','公司条件']);
  const batch = collect();
  assert.deepEqual(batch.reused[0].reviewCategories, ['公司条件']);
  assert.equal(submit('next',batch).total.reviewAllowed, 0);
  check('assess',['作息','公司条件']);
  assert.throws(reserve,/公司条件/);
  report('history', 'review', ['投递状态']);
  submit('lateReview',batch,batch.reused);
  check('verify',['作息','投递状态']);
  const pending = collect();
  assert.deepEqual(pending.reused[0].reviewCategories, ['投递状态']);
  submit('again',pending,pending.reused);
  check('verify',['作息','投递状态']);
  assert.throws(reserve,/投递状态/);
  report('handled', 'already');
  const handled = collect();
  assert.equal(handled.receipts[0].check.status, 'already');
  assert.equal(submit('last',handled).total.final.already, 1);
  check('verify',['作息']);
  assert.throws(reserve,/已处理/);
});

test('当前明确排除的岗位退出待核对，旧投递状态提示仍阻止发送', t => {
  const {db,match,report,check,reserve,resumeId,directory} = fixture(t);
  match();
  report('history','review',['投递状态']);
  check('verify',['投递状态']);
  t.mock.timers.tick(10);
  saveMatches(db, [{...job, role:job.title, level:'low', resumeId, strengths:[], gaps:['学历'],
    reason:'正文要求本科，当前学历大专', advice:'排除'}]);
  assert.equal(listOpportunities(db, []).counts.verify, 0);
  assert.equal(readSnapshot(directory).workplaceJobs[0].lifecycle.phase, 'excluded');
  assert.throws(reserve,/投递状态/);
});

test('超过缓存期仅重新采集列表，未完成新评估前仍保留投递状态待核实', t => {
  const {db,match,report,check,reserve} = fixture(t);
  match();
  report('history','review',['投递状态']);
  t.mock.timers.tick(86400000);
  const batch = saveSearchBatch(db,{...account,jobs:[{id:job.id,title:job.title,company:job.company}]});
  assert.deepEqual(batch.detailIds, [job.id]);
  saveRoundReport(db,'search',{roundId:'listOnly',observed:{zhaopin:[job.id]},receipts:batch.receipts});
  check('verify',['投递状态']);
  assert.throws(reserve,/投递状态/);
});
