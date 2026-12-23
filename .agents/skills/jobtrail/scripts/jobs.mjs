import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { doctor } from './doctor.mjs';
import { dashboardUrl } from './dashboard.mjs';
import { schedulePlan } from './schedule.mjs';
import {
  choice, finishAction, historyKinds, listActions, listHistory, listJobs, listMessages, listPipeline, listProgress,
  openStore, platformId, progressStages, readProfile, replyStatuses, requiredString, reserveAction, saveGrant,
  saveJobProgress, saveJobs, saveMessages, savePreferences, saveResume, syncHistory,
} from './store.mjs';
import { activeAccounts, resumeVersion, resumeVersions, restoreResume, saveActiveAccount, saveCompany } from './profile.mjs';
import { saveFavorite, saveMatches } from './listings.mjs';
import { saveThreadSettings } from './followups.mjs';
import { repairPlan, recordSync } from './repair.mjs';
import { insights, previewSelection } from './insights.mjs';
import { searchReport } from './search-report.mjs';
import { saveSearchBatch } from './search-batch.mjs';
import { applyReport } from './apply-report.mjs';
import { saveRoundReport } from './round-reports.mjs';
import { chats, saveChat } from './chats.mjs';
import { greetingDraft } from './greetings.mjs';
import { interviewStatuses, readInterviews } from './interviews.mjs';
import { syncBossInterviews } from './boss-interviews.mjs';

const writers = new Set([
  'prefs-save', 'resume-save', 'grant-save', 'account-save', 'jobs-save', 'search-batch', 'reserve', 'finish', 'history-save', 'messages-save',
  'progress-save', 'company-save', 'match-save', 'thread-save', 'sync-save', 'favorite-save', 'resume-restore', 'chat-save', 'boss-interviews-save',
]);
const readers = new Set(['profile', 'schedule-plan', 'jobs', 'actions', 'history', 'progress', 'pipeline', 'messages',
  'summary', 'analytics', 'repair-plan', 'followups', 'inbox', 'favorites', 'prefs-preview', 'resume-versions',
  'chats', 'greeting-draft', 'resume-text', 'search-report', 'apply-report', 'interviews']);

function jsonInput(file) {
  const contents = readFileSync(file === '-' ? 0 : file, 'utf8');
  return JSON.parse(contents.replace(/^\uFEFF/, ''));
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      'data-dir': { type: 'string' },
      platform: { type: 'string', multiple: true },
      account: { type: 'string' },
      kind: { type: 'string' },
      reply: { type: 'string' },
      stage: { type: 'string' },
      company: { type: 'string' },
      thread: { type: 'string' },
      job: { type: 'string', multiple: true },
      input: { type: 'string' },
      local: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });

  const [command] = positionals;
  if (values.help || !command) {
    return {
      usage: 'node scripts/jobs.mjs <command> [--platform 51job] [--input file.json] [--data-dir path]',
      doctor: 'doctor [--platform 51job|boss|liepin|zhaopin] [--local]',
      read: [...readers],
      write: [...writers],
      maintenance: ['backup', 'backups', 'restore --input file.json'],
    };
  }
  if (positionals.length !== 1) throw new Error('每次执行一个命令');

  const selected = [...new Set((values.platform ?? []).map(platformId))];
  const directory = resolve(values['data-dir'] ?? (process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'JobTrail') : join(homedir(), '.jobtrail')));
  if (command === 'doctor') return doctor(directory, selected, values.local ?? false);
  if (['backup','backups','restore'].includes(command)) {
    const { backupStore, listBackups, restoreStore } = await import('./backup.mjs');
    if (command === 'backups') return listBackups(directory);
    if (command === 'backup') return backupStore(directory);
    if (!values.input) throw new Error('请提供备份 id 和恢复确认');
    return restoreStore(directory, jsonInput(values.input));
  }
  if (!writers.has(command) && !readers.has(command)) throw new Error(`未知命令 ${command}`);
  if (selected.length > 1) throw new Error('该命令一次使用一个平台');

  if (writers.has(command) && !values.input) throw new Error('写入命令需要 --input 指定 UTF-8 JSON 文件');
  const input = values.input ? jsonInput(values.input) : {};
  const savingReport = ['search-report', 'apply-report'].includes(command) && Object.hasOwn(input ?? {}, 'roundId');
  const writing = writers.has(command) || savingReport;
  const { DatabaseSync } = await import('node:sqlite');
  const db = openStore(DatabaseSync, directory, writing);
  const [platform] = selected;
  try {
    switch (command) {
      case 'schedule-plan': {
        if (platform) throw new Error('定时任务请用 --input 中的 platforms 指定平台');
        db?.exec('BEGIN');
        return schedulePlan(readProfile(db), input);
      }
      case 'profile': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('本轮条件应为 JSON 对象');
        db?.exec('BEGIN');
        return readProfile(db, values.input ? input : undefined);
      }
      case 'greeting-draft': return greetingDraft(db,input);
      case 'chat-save': return saveChat(db,input);
      case 'chats': {
        const all = chats(db,platform,values.account,values.thread);
        return all.filter(t=>!values.company || [t.company,t.chatCompany].some(name=>name?.includes(values.company)))
          .map(({messages,...meta})=>values.thread ? {...meta,messages} : meta);
      }
      case 'prefs-preview': {
        db?.exec('BEGIN');
        const { before, after, search, exclusions } = previewSelection(db, input);
        return { before, after, search, exclusions };
      }
      case 'search-report': {
        if (savingReport) return saveRoundReport(db, 'search', input);
        db?.exec('BEGIN');
        return searchReport(db, input);
      }
      case 'apply-report': {
        if (savingReport) return saveRoundReport(db, 'apply', input);
        db?.exec('BEGIN');
        return applyReport(db, input);
      }
      case 'favorites': return listJobs(db, platform, input, values.job ?? []).filter(job => job.favoriteAt)
        .sort((a,b) => b.favoriteAt.localeCompare(a.favoriteAt));
      case 'favorite-save': return saveFavorite(db, input);
      case 'resume-text': {
        if (input.file !== undefined) {
          if (!isAbsolute(requiredString(input.file, 'PDF 文件'))) throw new Error('请填写 PDF 的绝对路径');
          const { extractPdfText } = await import(new URL('resume-pdf.mjs', dashboardUrl));
          try { return await extractPdfText(readFileSync(input.file)); }
          catch (error) {
            if (error.code) throw new Error('无法读取这份本地 PDF');
            throw error;
          }
        }
        const resume = readProfile(db).resumes[0];
        if (!resume) throw new Error('当前还没有保存简历');
        if (resume.content) return { id: resume.id, content: resume.content };
        const { readCurrentResumePdfText } = await import(new URL('profile-service.mjs', dashboardUrl));
        return readCurrentResumePdfText(directory, resume.id);
      }
      case 'resume-versions': {
        if (input.id === undefined) return resumeVersions(db);
        const row = resumeVersion(db, input.id);
        if (!row) throw new Error('找不到这个简历版本');
        const { label, content, facts, originalName, fileOutdated } = JSON.parse(row.body);
        return { id: row.id, createdAt: row.createdAt, label, content, facts, originalName, fileOutdated };
      }
      case 'resume-restore': return restoreResume(db, input);
      case 'summary': return insights(db).summary;
      case 'analytics': return insights(db).effectiveness;
      case 'company-save': return saveCompany(db, input);
      case 'match-save': return saveMatches(db, input);
      case 'thread-save': return saveThreadSettings(db, input);
      case 'sync-save': return recordSync(db, input);
      case 'boss-interviews-save': return syncBossInterviews(db, input);
      case 'interviews': return readInterviews(db).filter(entry=>!platform||entry.platform===platform||entry.platformAppointments?.some(row=>row.platform===platform));
      case 'repair-plan': return repairPlan(db, platform, values.account, input);
      case 'inbox':
      case 'followups': {
        const standards = new Map(activeAccounts(db).map(item => [item.platform, item.account]));
        return listPipeline(db, platform, values.account, values.job ?? [], {
          override: input, thread: values.thread, company: values.company, includeUnlinked: command === 'inbox',
        }).filter(t => values.account || !standards.has(t.platform) || standards.get(t.platform) === t.account)
          .filter(t => command === 'inbox' ? t.needsReply : t.followupReady);
      }
      case 'prefs-save': return savePreferences(db, input);
      case 'resume-save': {
        requiredString(input.content, '已确认的简历正文');
        return saveResume(db, directory, input);
      }
      case 'grant-save': return saveGrant(db, input);
      case 'account-save': return saveActiveAccount(db, input);
      case 'jobs-save': return saveJobs(db, input);
      case 'search-batch': return saveSearchBatch(db, input);
      case 'jobs': return listJobs(db, platform, input, values.job ?? []);
      case 'reserve': return reserveAction(db, input);
      case 'finish': return finishAction(db, input);
      case 'history-save': return syncHistory(db, input);
      case 'progress-save': return saveJobProgress(db, input);
      case 'history': return listHistory(db, platform, values.account, values.job ?? [],
        values.kind === undefined ? undefined : choice(values.kind, historyKinds, '历史动作类型'));
      case 'progress': return listProgress(db, platform, values.account, values.job ?? [], {
        kind: values.kind === undefined ? undefined : choice(values.kind, historyKinds, '历史动作类型'),
        replyStatus: values.reply === undefined ? undefined : choice(values.reply, replyStatuses, '回复状态'),
        company: values.company === undefined ? undefined : requiredString(values.company, '公司名称'),
      });
      case 'pipeline': return listPipeline(db, platform, values.account, values.job ?? [], {
        stage: values.stage === undefined ? undefined
          : choice(values.stage, [...progressStages, ...interviewStatuses, 'unanswered', 'archived', 'unknown'], '进展状态'),
        company: values.company === undefined ? undefined : requiredString(values.company, '公司名称'),
        thread: values.thread,
      });
      case 'actions': return listActions(db, platform, values.account, values.job ?? []);
      case 'messages-save': return saveMessages(db, input);
      case 'messages': return listMessages(db, platform, values.account, values.thread);
    }
  } finally {
    db?.close();
  }
}

try {
  const result = await main();
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} catch (error) {
  process.stdout.write(JSON.stringify({ error: error.message }) + '\n');
  process.exitCode = 1;
}
