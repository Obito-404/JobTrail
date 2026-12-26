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
  listActions, reserveAction, transaction, validateDispatch,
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
  return { db, directory, match, report, check, reserve };
}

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
