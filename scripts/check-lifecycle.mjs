// Run the real CLI and dashboard against one simulated job, with no online platform access.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, basename } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { databaseName } from '../.agents/skills/jobtrail/scripts/core.mjs';
import { openStore } from '../.agents/skills/jobtrail/scripts/store.mjs';
import { clickReserved, sendReply, collectCandidates } from '../.agents/skills/jobtrail/scripts/workflows/browser.mjs';
import { createDashboardServer, databaseIdentity } from '../dashboard/serve.mjs';

const {
  values: { json },
} = parseArgs({ options: { json: { type: 'boolean' } } });
const skill = fileURLToPath(new URL('../.agents/skills/jobtrail/', import.meta.url));
const results = {
  mode: 'simulation',
  measuredAt: new Date().toISOString(),
  job: 'B01',
  thread: 'hr-b01',
  stages: [],
  branches: [],
  calls: 0,
};
const parent = resolve(tmpdir());
const root = mkdtempSync(join(parent, 'jobtrail-lifecycle-'));
const main = join(root, 'main');
let dir = main,
  branch = null;
delete process.env.JOBTRAIL_RUN_ID;
process.env.JOBTRAIL_DATA_DIR = dir;
const day = (n, clock = '10:00') => Date.parse('2026-12-' + String(n).padStart(2, '0') + 'T' + clock + ':00+08:00');
mock.timers.enable({ apis: ['Date'], now: day(1, '09:00') });
const at = (n, h) => mock.timers.setTime(day(n, h));
const ts = () => new Date().toISOString();
const clock = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');

// Each CLI call opens a fresh connection and shares the simulated clock.
function cli(name, input, flags = [], expected) {
  const init = "import {mock} from 'node:test'; mock.timers.enable({apis:['Date'],now:" + Date.now() + '});';
  const args = [
    '--no-warnings',
    '--import=data:text/javascript,' + encodeURIComponent(init),
    'scripts/jobs.mjs',
    name,
    '--data-dir',
    dir,
    ...(input === undefined ? [] : ['--input', '-']),
    ...flags,
  ];
  const out = spawnSync(process.execPath, args, {
    cwd: skill,
    windowsHide: true,
    env: { ...process.env, JOBTRAIL_DATA_DIR: dir },
    input: JSON.stringify(input),
    encoding: 'utf8',
    timeout: 20000,
    maxBuffer: 8000000,
  });
  if (out.error) throw out.error;
  let val;
  try {
    val = JSON.parse(out.stdout);
  } catch {
    throw Error(name + ' ' + out.stderr + ' ' + out.stdout);
  }
  results.calls++;
  if (expected) {
    assert.equal(out.status, 1, name + ' ' + JSON.stringify(val).slice(0, 150));
    assert.match(val.error, expected);
    return val.error;
  }
  if (out.status) throw Error(name + ' ' + JSON.stringify(val));
  return val;
}
const read = (name, ...flags) => cli(name, undefined, flags);
async function withDB(fn) {
  const db = openStore(DatabaseSync, dir, true);
  try {
    return await fn(db);
  } finally {
    db.close();
  }
}
async function board(endpoint = 'dashboard', input, expect = 200) {
  const server = createDashboardServer(dir, {
    watchPlan: false,
    execute: async () => {
      throw Error('禁止后台执行');
    },
  });
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const health = await (await fetch(origin + '/api/health')).json();
    assert.equal(health.database, databaseIdentity(dir));
    const r = await fetch(
      origin + '/api/' + endpoint,
      { headers: { origin, 'X-JobTrail-Profile': '1', 'Content-Type': 'application/json' },
        ...(input ? { method: 'POST', body: JSON.stringify(input) } : {}) }
    );
    const data = r.status === 204 ? null : await r.json();
    assert.equal(r.status, expect, endpoint + ' ' + JSON.stringify(data?.error));
    return data;
  } finally {
    await new Promise((ok) => server.close(ok));
  }
}
// Every alternate ending runs in a copy of the same application, never on the main timeline.
async function fork(label, fn) {
  const time = Date.now();
  const dest = mkdtempSync(join(root, 'branch-'));
  await withDB((db) => backup(db, join(dest, databaseName)));
  dir = dest;
  branch = label;
  try {
    await fn();
  } finally {
    dir = main;
    branch = null;
    mock.timers.setTime(time);
  }
}
const account = { platform: 'boss', account: 'demo' };
const target = { ...account, jobId: results.job, threadId: results.thread };
const job = {
  platform: 'boss',
  id: target.jobId,
  title: '软件工程师',
  company: '模拟企业 B01',
  url: 'https://www.zhipin.com/job_detail/B01.html',
  location: '上海',
};
const label = '投递简历';
const page = (current, control, last, timeout = false) => {
  const p = {
    clicks: 0,
    evaluate: async (fn) => {
      switch (fn.name) {
        case 'readControls':
          return [control];
        case 'currentPage':
          return { identity: 'demo', ...current };
        case 'readBossMessage':
          return last;
        case 'readIdentity':
          return 'demo';
        case 'readVisibleChat':
          return null;
        case '':
          return '';
        default:
          throw Error('未知模拟页面读取器 ' + fn.name);
      }
    },
    fill: async (_editor, text) => {
      current.text = text;
    },
    click: async (selector) => {
      assert.equal(selector, 'text=' + JSON.stringify(control));
      p.clicks++;
      if (timeout) throw Error('模拟点击超时');
    },
  };
  return p;
};
const verify = ({ id, actionUid }, evidence, extra = {}) =>
  cli('finish', { id, actionUid, status: 'verified', evidence, eventAt: ts(), ...extra });
const message = (id, direction, text) => cli('messages-save', [{ ...target, id, direction, text, sentAt: ts() }]);
const progress = (stage, evidence, readWithoutReply = false) =>
  cli('progress-save', [{ ...target, stage, readWithoutReply, evidence, checkedAt: ts() }]);
let recordKey, meetingId;
async function check(title, group, phase, detail = '') {
  const snap = await board();
  assert.equal(snap.dataRevision, read('revision').dataRevision, title);
  assert.deepEqual(snap.summary, read('summary'), title);
  await board('dashboard?since=' + snap.dataRevision + '&day=' + snap.summary.day, undefined, 204);
  assert.equal(snap.workplaceJobs.length, 1);
  const card = snap.workplaceJobs[0];
  assert.equal(card.id, target.jobId);
  assert.deepEqual(
    [card.lifecycle.group, card.lifecycle.phase],
    [group, phase],
    title + ' ' + JSON.stringify(card.lifecycle)
  );
  if (phase === 'pending') {
    assert.equal(snap.records.length, 0);
    assert.equal(snap.events.filter((e) => e.result === 'pending').length, 1);
  } else if (group !== 'jobs') {
    assert.equal(snap.records.length, 1);
    const row = snap.records[0];
    assert.equal(row.lifecycle.phase, phase);
    recordKey ??= row.key;
    assert.equal(row.key, recordKey);
    const pipeline = read('pipeline', '--platform', 'boss', '--job', target.jobId);
    assert.equal(pipeline.length, 1);
    assert.equal(pipeline[0].jobId, target.jobId);
    assert.equal(pipeline[0].threadId, target.threadId);
    if (group === 'interviews' || group === 'ended') assert.equal(pipeline[0].currentStage, phase);
  }
  if (phase === 'interview') {
    assert.equal(snap.interviews[0].status, 'interview');
    assert.equal(snap.interviews[0].recordKey, recordKey);
  } else if (meetingId) {
    assert.equal(snap.interviews.length, 1);
    const m = snap.interviews[0];
    assert.equal(m.id, meetingId);
    assert.equal(m.recordKey, recordKey);
    assert.equal(m.status, phase);
    assert.equal(snap.summary.followupReady, 0);
    assert.equal(m.ended, group === 'ended');
  }
  const info = {
    when: clock(),
    title,
    group,
    phase,
    detail,
    rounds: snap.interviews[0]?.rounds.length ?? 0,
    actions: snap.events.length,
    branch,
  };
  results[branch ? 'branches' : 'stages'].push(info);
  if (!json) console.log(info.when, branch || '主线', title, phase);
  return snap;
}
const update = async (status, fields = {}) => {
  const [m] = read('interviews');
  assert.equal(m.id, meetingId);
  const res = await board('interview', { id: m.id, version: m.version, status, ...fields });
  assert.equal(res.savedInterviewId, m.id);
  assert.equal(res.interviews[0].version, m.version + 1);
  return m;
};

try {
  mkdirSync(main);
  cli('account-save', { ...account, label: 'demo', evidence: '模拟账号' });
  cli('prefs-save', {
    versions: read('profile', '--brief').versions,
    roles: ['软件工程师'],
    locations: ['上海'],
    platforms: ['boss'],
    monthlyMinCny: 11000,
  });
  const editor = await board('profile/preferences');
  assert.equal(editor.preferences.monthlyMinCny, 11000);
  await board('profile/preferences', { versions: editor.versions, preferences: { followupDays: 3, maxFollowups: 1 } });
  const current = read('profile', '--brief');
  assert.equal(current.preferences.maxFollowups, 1);
  const cv = cli('resume-save', {
    currentId: current.resumes[0]?.id ?? null,
    label: '演示工程师简历',
    content: '用 Node.js 实现 SQLite 数据同步和自动化测试。',
    facts: ['Node.js 开发', 'SQLite 数据同步'],
  });
  const saved = await board('profile');
  assert.equal(saved.resume.id, cv.id);
  assert.equal(saved.dataRevision, read('revision').dataRevision);
  assert.equal(read('outbound').paused, false);
  assert.equal(read('opportunities').total, 0);
  results.stages.push({
    when: clock(),
    title: '建立模拟档案',
    phase: 'profile',
    detail: '上海软件工程师，月薪 11,000 元起。设定至少隔 3 天，最多跟进 1 次。机会池初始为空。',
  });
  if (!json) console.log(clock(), '主线', '建立模拟档案');

  const search = { platforms: ['boss'], requestId: 'search-B01' };
  const run = cli('search-start', search);
  assert.equal(cli('search-start', search).round.id, run.round.id);
  const input = { ...account, roundId: run.round.id, batchId: run.nextBatchId };
  const batch = await withDB((db) =>
    collectCandidates({ evaluate: async (fn) => (fn.name === 'readBarrier' ? null : [job]) }, db, {
      ...input,
      checkpoint: '软件工程师第 1 页',
    })
  );
  assert.deepEqual(batch.detailIds, [job.id]);
  await check('发现岗位', 'jobs', 'assess', '采集到 B01，尚未完成详情和简历比对。');
  at(1, '09:02');
  cli('jobs-save', [
    { ...job, monthlyMinCny: 14500, description: '用 Node.js 开发数据同步服务，维护 SQLite 和自动化测试。' },
  ]);
  assert.deepEqual(cli('search-status', { roundId: input.roundId }).next.savedDetailIds, [job.id]);
  cli('search-assess', {
    ...input,
    matches: [
      {
        id: job.id,
        resumeId: cv.id,
        role: job.title,
        level: 'high',
        strengths: ['有同类同步模块开发经历'],
        reason: 'Node.js 与 SQLite 经历符合岗位要求',
        advice: '优先核实',
      },
    ],
  });
  assert.equal(cli('search-finish', { roundId: input.roundId }).total.final.matched, 1);
  assert.equal(read('opportunities').counts.ready, 1);
  await check('核对详情并匹配', 'jobs', 'ready', '起薪 14,500 元，简历和职责匹配，进入可投递分组。');

  // Interrupt the click after the reservation and verify the original receipt.
  at(1, '09:10');
  cli('apply-report', { roundId: 'apply-B01', revision: 1, targets: { boss: [{ id: job.id }] } });
  const submit = {
    ...target,
    requestId: 'apply-B01',
    kind: 'apply',
    authorization: 'selected',
    resumeId: cv.id,
    onlineResumeVersion: '模拟版 v1',
  };
  const a = cli('reserve', submit);
  assert.ok(a.proceed);
  await check('登记投递', 'records', 'pending', '锁定原岗位，等待点击及回执。');
  const first = page({ href: job.url }, label, null, true);
  const click = () => withDB((db) => clickReserved(first, db, { ...a, label }));
  await assert.rejects(click(), /模拟点击超时/);
  const [pending] = read('pending');
  assert.equal(pending.stage, 'attempted');
  assert.equal(pending.id, a.id);
  assert.equal(pending.actionUid, a.actionUid);
  cli('finish', { ...a, actionUid: 'stale', status: 'verified', evidence: '迟到的其他回执' }, [], /actionUid/);
  cli('finish', { ...a, status: 'failed', evidence: '点击超时' }, [], /platformRejected/);
  const retry = cli('reserve', submit);
  assert.equal(retry.replayed, true);
  assert.equal(retry.proceed, false);
  assert.equal(retry.id, a.id);
  await assert.rejects(click(), /已尝试/);
  assert.equal(first.clicks, 1);
  await check(
    '超时后核对原动作',
    'records',
    'pending',
    '超时不能直接记成失败，重新登记和再次点击都被拦截。累计点击 1 次。'
  );
  at(1, '09:13');
  verify(a, '在原岗位找到投递成功回执', { threadId: target.threadId, eventAt: pending.attemptedAt });
  assert.equal(verify(a, '再次核对同一投递').replayed, true);
  const app = cli('apply-report', {
    roundId: 'apply-B01',
    revision: 2,
    targets: { boss: [{ id: job.id, actionIds: [a.id] }] },
  });
  assert.equal(app.total.sent, 1);
  assert.equal(read('pending').length, 0);
  message('opening', 'outgoing', '简历已投递，期待沟通。');
  progress('waiting', '确认投递成功，尚无回复');
  await check('原投递核实成功', 'records', 'sent', '原编号核实，岗位和原会话均保持唯一。');

  // The waiting period and incoming reply must belong to this same thread.
  at(2);
  progress('waiting', '原会话显示已读未回复', true);
  assert.equal(read('followups').length, 0);
  await check('已读未回复', 'records', 'sent', '距离上次发信不足 3 天，没有生成跟进任务。');
  await fork('招聘方拒绝', async () => {
    progress('rejected', '模拟招聘方明确表示不再推进');
    await check('对方拒绝', 'ended', 'rejected', '核对后结束该岗位。');
  });
  await fork('主动归档', async () => {
    const [row] = (await board()).records;
    await board('record', { action: 'archive', key: row.key, messageKey: row.messageKey, archived: true });
    await check('主动归档', 'ended', 'archived', '在看板结束当前沟通。');
  });
  at(4, '09:00');
  const waiting = await board();
  const dueAt = Date.parse(waiting.refreshAt);
  assert.equal(waiting.summary.followupReady, 0);
  assert.equal(dueAt, Date.parse(waiting.records[0].sentAt) + 3 * 86400000);
  mock.timers.setTime(dueAt);
  const onTime = await board();
  assert.equal(onTime.dataRevision, waiting.dataRevision);
  assert.equal(onTime.summary.day, waiting.summary.day);
  assert.equal(onTime.summary.followupReady, 1);
  assert.equal(onTime.refreshAt, null);
  at(4);
  const due = read('followups');
  assert.equal(due.length, 1);
  assert.equal(due[0].threadId, target.threadId);
  await check('同一会话到期跟进', 'records', 'follow', '间隔已满，只有这条会话符合跟进条件。');
  const follow = {
    ...target,
    kind: 'message',
    authorization: 'standing',
    operation: 'follow-up:opening',
    requestId: 'follow-B01',
    text: '您好，想了解一下软件工程师岗位的进展，如有需要我可以补充项目资料。',
  };
  cli('draft-save', { ...follow, reason: '等待核实跟进授权和原会话' });
  cli('reserve', follow, [], /授权/);
  cli('grant-save', { ...account, kind: 'followup', enabled: true });
  const f = cli('reserve', follow);
  assert.equal(f.proceed, true);
  const msgPage = page({ href: 'https://www.zhipin.com/web/geek/chat', text: follow.text }, '发送', {
    id: 'opening',
    direction: 'outgoing',
  });
  await withDB((db) => clickReserved(msgPage, db, { ...f, label: '发送' }));
  verify(f, '模拟会话可见跟进原文');
  assert.equal(msgPage.clicks, 1);
  message('follow', 'outgoing', follow.text);
  assert.equal(read('pipeline')[0].followupCount, 1);
  assert.equal(read('followups').length, 0);
  await check('完成一次跟进', 'records', 'sent', '无授权时被拦截。独立模拟授权后发出并核实一次，不再重复跟进。');
  await fork('一直未回', async () => {
    at(8);
    await check('跟进后仍未回复', 'ended', 'unanswered', '跟进已达上限并经过等待期，进入长期未回复。');
    at(9);
    message('late', 'incoming', '请补充项目经历。');
    await check('归档后迟到的来信', 'records', 'reply', '仅恢复这一条会话为待回复。');
  });
  at(5, '09:30');
  message('q1', 'incoming', '可以介绍一下你做过的数据同步项目吗？');
  assert.equal(read('inbox')[0].jobId, job.id);
  await check('收到 HR 来信', 'records', 'reply', '同一个 hr-b01 会话出现新来信。');
  at(5, '09:40');
  const reply = {
    ...target,
    requestId: 'reply-B01',
    authorization: 'standing',
    operation: 'reply:q1',
    text: '我使用 Node.js 和 SQLite 实现过数据同步，并编写了自动化测试。',
  };
  cli('draft-save', { ...reply, reason: '核对原会话及回复授权' });
  cli('reserve', { ...reply, kind: 'message' }, [], /授权/);
  cli('grant-save', { ...account, kind: 'reply', enabled: true });
  const rp = page({ href: 'https://www.zhipin.com/web/geek/chat', text: '' }, '发送', {
    id: 'q1',
    direction: 'incoming',
  });
  const r = await withDB((db) => sendReply(rp, db, reply, { editor: '.chat-input textarea' }));
  assert.equal(rp.clicks, 1);
  verify(r, '原会话中已显示回复');
  message('reply-out', 'outgoing', reply.text);
  progress('talking', '双方已沟通项目经历');
  assert.equal(read('inbox').length, 0);
  assert.equal(read('drafts').length, 0);
  await check(
    '已回复并继续沟通',
    'records',
    'talking',
    '跟进授权不能代替回复授权。补齐模拟授权后再次检查最新来信，核实发送回执。'
  );

  // Two rounds, one interview record. Fork alternatives before changing outcomes.
  at(6, '10:00');
  progress('interview', '收到模拟面试邀约，时间待双方确认');
  await check('收到面试邀约', 'interviews', 'interview', '已有邀约，尚未确认时间。');
  at(6, '10:30');
  const schedule = {
    ...target,
    date: '2026-12-08',
    time: '10:00',
    mode: '视频面试',
    place: '模拟线上会议室',
    evidence: '模拟双方已确认一面时间',
  };
  const meeting = cli('interview-save', schedule);
  meetingId = meeting.id;
  assert.equal(cli('interview-save', schedule).id, meetingId);
  cli('interview-save', { ...schedule, time: '10:30' }, [], /已有不同/);
  await check('确认一面', 'interviews', 'scheduled', '相同安排复用原编号，冲突时间被拦截。原岗位停止普通跟进。');
  const later = async (title, status, detail, fields = {}) => {
    const old = await update(status, fields);
    const snap = await check(
      title,
      ['onboarded', 'interview_failed', 'declined', 'cancelled', 'expired'].includes(status) ? 'ended' : 'interviews',
      status,
      detail
    );
    return { old, snap };
  };
  await fork('面试取消', async () => {
    at(7);
    await later('面试取消', 'cancelled', '进入已结束，不计为入职。');
  });
  await fork('邀约过期', async () => {
    at(9);
    await later('邀约过期', 'expired', '记录平台邀约过期，停止普通跟进。');
  });
  await fork('缺面试结果', async () => {
    at(10);
    await later('结果待补录', 'needs_review', '没有证据时保留待补录，不推断通过或失败。');
  });
  at(8, '10:00');
  const { old } = await later('一面进行中', 'interviewing', '在同一场面试记录中更新状态。');
  await board('interview', { id: old.id, version: old.version, status: 'cancelled' }, 409);
  at(8, '11:10');
  await later('一面待结果', 'awaiting_result', '旧版本写入被拒绝，最新状态没有被覆盖。');
  await fork('未通过面试', async () => {
    at(9);
    await later('一面未通过', 'interview_failed', '结束当前机会，面试规则将同公司加入跳过范围。');
    assert.equal(read('jobs')[0].screen.companyMode, 'blocked');
  });
  at(9, '15:30');
  await later('一面通过', 'passed', '通过一面，保留一面日期和记录。');
  at(10, '09:30');
  const round1 = read('interviews')[0].rounds[0];
  const round2 = { date: '2026-12-12', time: '14:00', mode: '现场面试', place: '模拟办公区', note: '二面沟通项目设计' };
  await later('确认二面', 'scheduled', '原记录追加第二轮，保留首轮时间与备注。', { rounds: [round1, round2] });
  at(12, '14:00');
  await later('二面进行中', 'interviewing', '同一岗位、同一个会话、同一个面试编号。');
  at(12, '15:15');
  await later('二面待结果', 'awaiting_result', '面试结束，等待反馈。');
  at(14, '11:00');
  await later('二面通过', 'passed', '通过二面，暂未收到正式录用通知。');
  at(15, '16:00');
  const offer = await later('收到 Offer', 'offer', '收到模拟录用通知，尚未决定。');
  assert.equal(offer.snap.effectiveness.funnel.offers, 1);
  assert.equal(offer.snap.effectiveness.funnel.onboarded, 0);
  await fork('主动拒绝 Offer', async () => {
    at(17);
    const { snap } = await later('拒绝 Offer', 'declined', '保留曾获 Offer 的事实，入职数为 0，并按公司规则跳过。');
    assert.equal(snap.effectiveness.funnel.offers, 1);
    assert.equal(snap.effectiveness.funnel.onboarded, 0);
    assert.equal(read('jobs')[0].screen.companyMode, 'blocked');
  });
  at(17, '11:10');
  const accepted = await later('接受 Offer', 'accepted', '只登记模拟决定，尚未计入入职。');
  assert.equal(accepted.snap.effectiveness.funnel.onboarded, 0);
  at(25, '09:00');
  const { snap } = await later('确认已入职', 'onboarded', '归入已结束。职位退出机会池，不再触发投递跟进。');
  const [m] = read('interviews');
  assert.deepEqual(m.rounds, [round1, round2]);
  assert.equal(m.id, meetingId);
  assert.equal(m.targets.length, 1);
  const expected = [
    'scheduled',
    'interviewing',
    'awaiting_result',
    'passed',
    'scheduled',
    'interviewing',
    'awaiting_result',
    'passed',
    'offer',
    'accepted',
    'onboarded',
  ];
  assert.deepEqual(
    m.history.map((h) => h.status),
    expected
  );
  const funnel = { sent: 1, replies: 1, interviews: 1, offers: 1, onboarded: 1 };
  assert.deepEqual(snap.effectiveness.funnel, funnel);
  assert.deepEqual(read('analytics').funnel, funnel);
  assert.equal(read('opportunities').total, 0);
  for (const name of ['followups', 'inbox', 'pending', 'drafts']) assert.equal(read(name).length, 0, name);
  assert.equal(read('pipeline', '--stage', 'onboarded').length, 1);
  const actions = read('actions');
  assert.equal(actions.length, 3);
  assert.ok(actions.every((a) => a.status === 'verified'));
  assert.equal(actions.filter((a) => a.body.kind === 'apply').length, 1);
  assert.equal(read('pipeline')[0].followupCount, 1);
  const dbCheck = await withDB((db) => db.prepare('PRAGMA integrity_check').get().integrity_check);
  assert.equal(dbCheck, 'ok');
  results.final = {
    funnel,
    interviewId: meetingId,
    rounds: m.rounds,
    history: m.history,
    recordKey,
    appliedClicks: first.clicks,
    followClicks: msgPage.clicks,
    replyClicks: rp.clicks,
    actions: actions.map((a) => ({ id: a.id, kind: a.body.kind, status: a.status })),
    pending: 0,
    opportunities: 0,
    inbox: 0,
    followups: 0,
    drafts: 0,
    dbCheck,
  };
  if (json) console.log(JSON.stringify(results, null, 2));
  else {
    console.log(
      '验证通过，主线 %d 个节点，%d 条独立分支。',
      results.stages.length,
      new Set(results.branches.map((row) => row.branch)).size
    );
    console.log('复盘统计', funnel);
  }
} finally {
  mock.timers.reset();
  if (dirname(root) === parent && basename(root).startsWith('jobtrail-lifecycle-'))
    rmSync(root, { recursive: true, force: true });
}
