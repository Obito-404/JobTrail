// Local documentation demo. Every record is fictional; use a fresh SQLite
// database and a simulated executor so no recruitment platform is contacted.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  openStore, saveResume, savePreferences, saveActiveAccount, saveJobs,
  saveMatches, syncHistory, saveJobProgress, saveChat, listPipeline, saveSetting,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { saveRoundReport } from '../.agents/skills/jobtrail/scripts/round-reports.mjs';
import { saveInterview } from '../.agents/skills/jobtrail/scripts/interviews.mjs';
import { recordSync } from '../.agents/skills/jobtrail/scripts/repair.mjs';
import { automationStatus, saveAutomation } from '../.agents/skills/jobtrail/scripts/automation.mjs';
import { recordActivity } from '../.agents/skills/jobtrail/scripts/scheduler/activity.mjs';
import { createDashboardServer } from '../dashboard/serve.mjs';

const directory = mkdtempSync(join(tmpdir(), 'jobtrail-docs-demo-'));
const db = openStore(DatabaseSync, directory, true);
const platforms = ['51job', 'boss', 'liepin', 'zhaopin'];
const account = 'demo-account';
const time = (days, hour = 10, minute = 0) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
};
const day = days => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' }).format(new Date(time(days)));
const companies = ['星桥智造','云帆数据','晴川科技','知野智能','远山软件','青禾数科',
  '拾光实验室','星野互联','栖云科技','澄海智联','林屿信息','微澜数字'];
const roles = ['AI 应用工程师','智能工作流工程师','Agent 开发工程师','企业知识库工程师',
  'Python 开发工程师','AI 产品技术顾问'];
const cities = ['广州', '深圳', '杭州'];
const neighborhoods = ['软件园', '科创中心', '数字产业园'];
const jobCounts = [12, 15, 12, 14];
const applicationCounts = [5, 6, 4, 5];
const platformIndex = job => platforms.indexOf(job.platform);
const jobIndex = job => Number(job.id.slice(5)) % 100;
const status = job => {
  const i = jobIndex(job);
  return i < applicationCounts[platformIndex(job)] || i === 8 || i === 12 ? 'matched'
    : i >= 10 ? 'excluded' : 'review';
};
try {
  const resume = saveResume(db, directory, {
    label: 'AI 应用工程师 · 演示简历',
    facts: ['三年 Python 与 Web 开发经验', '搭建企业知识库与自动化工作流', '负责上线后的监控和迭代'],
    content: '# 林小程（虚构示例）\nAI 应用工程师 · 3 年经验\n\n## 项目经历\n**企业知识库助手**\n通过文档检索和问答工作流，将示例团队的资料查找耗时降低 60%。\n\n**智能工单助手**\n基于 Python 和任务编排完成工单分类与分派。\n\n## 技术栈\nPython、Node.js、Vue、SQLite、RAG\n\n## 教育经历\n示例大学 · 计算机科学 · 本科',
  });
  savePreferences(db, {
    locations: cities, roles: ['AI 应用', 'Agent 开发', '智能工作流'],
    monthlyMinCny: 12000, monthlyMaxCny: 25000, platforms,
    doubleWeekend: 'prefer', educationMax: 'bachelor',
    companySize: { mode: 'prefer', bands: ['100-499', '500-999', '1000-9999'] },
    preferred: ['企业知识库、Agent 或工作流项目', '双休优先'],
    required: ['有实际 AI 应用场景'],
    preferredAreas: ['软件园', '高新区'],
    followupDays: 3, maxFollowups: 2,
    allowReviewCategories: ['作息'],
  });
  for (const platform of platforms) saveActiveAccount(db, { platform, account, label: '演示账号', evidence: '虚构数据' });
  const jobs = platforms.flatMap((platform, p) => Array.from({ length: jobCounts[p] }, (_, i) => {
    const n = p * 100 + i;
    const city = cities[(i + p) % cities.length];
    const min = i === 10 ? 7000 : 12000 + ((i + p) % 4) * 2000;
    const max = i === 10 ? 10000 : min + 7000;
    return {
      platform, id: 'demo-' + n, title: roles[(i + p) % roles.length], company: companies[(i + p * 3) % companies.length] + '（演示）',
      location: city, address: city + ' · ' + neighborhoods[(i + p) % 3],
      monthlyMinCny: min, monthlyMaxCny: max, salaryLabel: min / 1000 + '–' + max / 1000 + 'K',
      url: 'https://example.invalid/jobs/demo-' + n,
      companySize: { minEmployees: 100, maxEmployees: 499 },
      education: { minimum: 'bachelor', label: '本科' }, doubleWeekend: i === 9 ? 'unknown' : 'yes',
      description: '负责企业知识库和智能工作流的开发、上线及维护，参与业务需求分析与方案迭代。熟悉 Python、API 集成与大模型应用。',
      availability: { status: 'open', checkedAt: time(0, 8), evidence: '演示岗位' },
    };
  }));
  const receipts = saveJobs(db, jobs).receipts;
  saveMatches(db, jobs.map(job => {
    const assessment = status(job);
    return {
      platform: job.platform, id: job.id, resumeId: resume.id,
      level: assessment === 'matched' ? 'high' : assessment === 'review' ? 'review' : 'low',
      strengths: ['有企业知识库和智能工作流经验'], gaps: assessment === 'review' ? ['作息安排待确认'] : [],
      reason: assessment === 'matched' ? '项目经历与岗位场景契合' : assessment === 'review' ? '作息安排待核实' : '薪资或岗位方向不符',
      advice: assessment === 'matched' ? '建议投递' : '核实要求后决定',
      role: 'AI 应用', ...(assessment === 'review' ? { reviewCategories: ['作息'] } : {}),
    };
  }));
  saveRoundReport(db, 'search', {
    roundId: 'demo-search', observed: Object.fromEntries(platforms.map(platform => {
      const ids = jobs.filter(job => job.platform === platform).map(job => job.id);
      return [platform, [...ids, ...ids.slice(0, platforms.indexOf(platform) + 2)]];
    })), receipts,
    assessments: jobs.map(job => ({ platform: job.platform, id: job.id, status: status(job),
      reason: status(job) === 'matched' ? '项目匹配' : status(job) === 'review' ? '作息待核实' : '薪资或方向不符' })),
  });

  const applied = jobs.filter(job => jobIndex(job) < applicationCounts[platformIndex(job)]);
  for (const job of applied) {
    const i = jobIndex(job);
    const p = platformIndex(job);
    const link = { platform: job.platform, account, jobId: job.id, threadId: job.id + '-chat' };
    const eventAt = time(i < [2, 3, 1, 2][p] && i !== 2 ? 0 : -i - p, 8, i * 5);
    const stage = i === 0 ? 'talking' : i === 2 ? 'interview' : i === 4 ? 'rejected' : 'waiting';
    syncHistory(db, [{
      ...link, eventAt, kind: job.platform === 'boss' ? 'resume_sent' : 'apply', evidence: '演示投递回执',
      ...(stage === 'waiting' ? { replyCheck: { status: 'waiting', checkedAt: time(0, 8, 35), evidence: '演示未回复状态' } } : {}),
    }]);
    saveJobProgress(db, [{ ...link, stage, checkedAt: time(0, 8, 35), evidence: '演示会话核对', readWithoutReply: i === 3 }]);
    const messages = [{ id: 'intro', direction: 'outgoing', text: '您好！我曾负责企业知识库与智能工单项目，帮助团队缩短资料检索时间。希望了解贵团队的 AI 应用岗位。', sentAt: eventAt }];
    if (i === 0) messages.push({ id: 'reply', direction: 'incoming', text: '你好，项目经历挺匹配。能简单介绍一下知识库上线后的实际效果吗？', sentAt: time(0, 8, 25) });
    if (i === 2) messages.push({ id: 'invite', direction: 'incoming', text: '我们想安排一次技术交流，方便沟通项目实现方案吗？', sentAt: time(-1, 14) });
    if (i === 4) messages.push({ id: 'reply', direction: 'incoming', text: '感谢投递，当前岗位已有其他候选人进入下一轮。祝求职顺利！', sentAt: time(-1, 16) });
    saveChat(db, { ...link, coverage: 'visible', messages });
  }
  const pipeline = listPipeline(db, null, null, []);
  const interviews = applied.filter(job => jobIndex(job) === 2);
  interviews.forEach((job, i) => {
    const record = pipeline.find(row => row.platform === job.platform && row.jobId === job.id);
    saveInterview(db, {
      status: i === 2 ? 'awaiting_result' : i === 3 ? 'offer' : 'scheduled',
      date: day([0, 2, -2, -4][i]), time: i === 0 ? '14:30' : '10:00',
      mode: i % 2 ? '视频面试' : '现场面试', place: '演示面试地点',
      note: '准备介绍知识库项目和技术方案',
    }, record);
  });
  for (const platform of platforms) {
    for (const scope of ['jobs', 'history', 'messages', 'interviews']) {
      recordSync(db, { platform, account, scope, checkedAt: time(0, 8, 35), status: 'complete', note: '演示同步' });
    }
  }
  const plan = automationStatus(db);
  plan.config.mode = 'review';
  plan.config.jobs.limit = 20;
  plan.config.progress.end = '19:00';
  saveAutomation(db, plan);
  const run = {
    id: 'demo-run', status: 'complete', tasks: ['jobs', 'progress'], platforms,
    startedAt: time(0, 8), finishedAt: time(0, 8, 8), sent: 0, pending: 0,
    usage: platforms.map(platform => ({ platform, pages: 8, sends: 0 })),
    results: platforms.flatMap(platform => ['jobs', 'messages', 'interviews'].map(scope => ({ platform, scope, status: 'complete' }))),
  };
  saveSetting(db, 'automationState', { runs: [run], issues: [], last: {} });
  recordActivity(db, run.id, 'start', null, { tasks: run.tasks, selected: platforms }, new Date(run.startedAt));
  for (const platform of platforms) {
    recordActivity(db, run.id, 'probe', platform, {}, new Date(time(0, 8, 1)));
    recordActivity(db, run.id, 'stage', platform, { step: 'search' }, new Date(time(0, 8, 2)));
    recordActivity(db, run.id, 'match', platform, { rows: jobs.filter(job => job.platform === platform).map(job => ({
      level: status(job) === 'matched' ? 'high' : status(job) === 'review' ? 'review' : 'low',
      reviewCategories: status(job) === 'review' ? ['作息'] : [],
    })) }, new Date(time(0, 8, 4)));
    recordActivity(db, run.id, 'messages', platform, { added: 5, incomingAdded: 2 }, new Date(time(0, 8, 5)));
    recordActivity(db, run.id, 'sync', platform, { status: 'complete', scope: 'messages' }, new Date(time(0, 8, 6)));
  }
  recordActivity(db, run.id, 'finish', null, run, new Date(run.finishedAt));
} finally {
  db.close();
}

const server = createDashboardServer(directory, { execute: async () => 'stopped' });
// Even the simulated scheduler prepares platform pages before its executor.
// Keep the demo interactive for local edits, but never schedule a real run.
server.removeAllListeners('plan-saved');
server.listen(0, '127.0.0.1', () => {
  console.log('演示看板 ' + 'http://127.0.0.1:' + server.address().port + '/');
  console.log('独立演示数据库 ' + directory);
});
