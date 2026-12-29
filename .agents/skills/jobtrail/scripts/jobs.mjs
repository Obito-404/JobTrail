import { readFileSync } from 'node:fs';
import { dataDirectory } from './os/index.mjs';
import { isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';
import { doctor } from './doctor.mjs';
import { dashboardUrl } from './dashboard.mjs';
import { schedulePlan } from './schedule.mjs';
import { automationStatus, runContext, saveAutomation } from './automation.mjs';
import { accessStep, reserveForExecution } from './access/browser.mjs';
import { intervals, saveIntervals } from './access/intervals.mjs';
import { resumePlatform } from './scheduler/limits.mjs';
import { resolveRunId } from './scheduler/state.mjs';
import { readActivity, recordActivity, reportStep } from './scheduler/activity.mjs';
import { pendingReviews, saveReview } from './workflows/review.mjs';
import {
  choice, dataRevision, finishAction, historyKinds, listActions, pendingActions, listHistory, listMessages, listPipeline, listProgress,
  openStore, platformId, progressStages, readProfile, replyStatuses, requiredString, saveGrant, saveManualApply,
  saveJobProgress, saveJobs, saveMessages, savePreferences, saveResume, syncHistory, transaction,
} from './store.mjs';
import { activeAccounts, resumeVersion, resumeVersions, restoreResume, saveActiveAccount, saveCompany } from './profile.mjs';
import { saveFavorite, saveMatches } from './listings.mjs';
import { saveThreadSettings } from './followups.mjs';
import { repairPlan, recordSync } from './repair.mjs';
import { insights, previewSelection } from './insights.mjs';
import { listCurrentJobs, listOpportunities } from './lifecycle.mjs';
import { searchReport } from './search-report.mjs';
import { saveSearchBatch } from './search-batch.mjs';
import { startSearch, assessSearch, searchStatus, finishSearch } from './workflows/search.mjs';
import { applyReport } from './apply-report.mjs';
import { saveRoundReport } from './round-reports.mjs';
import { chats, saveChat } from './chats.mjs';
import { greetingDraft } from './greetings.mjs';
import { interviewStatuses, interviewTarget, interviewTargets, readInterviews, saveInterview } from './interviews.mjs';
import { syncBossInterviews } from './boss-interviews.mjs';

import { listDrafts, saveDraft } from './drafts.mjs';
import { outboundStatus, saveOutbound } from './outbound.mjs';

const writers = new Set([
  'draft-save', 'outbound-save', 'search-start', 'search-assess', 'search-finish',
  'automation-save', 'intervals-save', 'access-resume', 'interview-save', 'review-save','activity-save',
  'prefs-save', 'manual-apply-save', 'resume-save', 'grant-save', 'account-save', 'jobs-save', 'search-batch', 'reserve', 'finish', 'history-save', 'messages-save',
  'progress-save', 'company-save', 'match-save', 'thread-save', 'sync-save', 'favorite-save', 'resume-restore', 'chat-save', 'boss-interviews-save',
]);
const readers = new Set(['profile', 'automation', 'intervals','run-log', 'review-item', 'schedule-plan', 'jobs', 'actions', 'history', 'progress', 'pipeline', 'messages',
  'summary', 'revision', 'outbound', 'pending', 'analytics', 'repair-plan', 'followups', 'inbox', 'favorites', 'opportunities', 'prefs-preview', 'resume-versions',
  'chats', 'drafts', 'greeting-draft', 'resume-text', 'search-report', 'search-status', 'apply-report', 'interviews']);

function jsonInput(file) {
  const contents = readFileSync(file === '-' ? 0 : file, 'utf8');
  return JSON.parse(contents.replace(/^\uFEFF/, ''));
}

function registerInterview(db, input) {
  const platform = platformId(input.platform);
  const account = requiredString(input.account, '已核对账号');
  if (!input.jobId && !input.threadId) throw new Error('请指定已关联的岗位或会话');
  const rows = listPipeline(db, platform, account, input.jobId ? [input.jobId] : [], { thread: input.threadId });
  if (rows.length !== 1 || !rows[0].company) throw new Error('请先核实面试关联的投递记录');
  const row = rows[0];
  const date = requiredString(input.date, '确认的面试日期');
  const time = requiredString(input.time, '确认的面试时间');
  const note = requiredString(input.evidence, '已确认的面试依据');
  const existing = readInterviews(db).find(i => interviewTargets(i).includes(interviewTarget(row)) || i.id === row.interview?.id);
  if (existing) {
    if (existing.rounds.some(r => r.date === date && r.time === time)) return existing;
    throw new Error('已有不同的面试安排，请核实后在看板更新');
  }
  return saveInterview(db, { status:'scheduled', date, time, note, mode:input.mode, place:input.place }, row);
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      'data-dir': { type: 'string' },
      'run-id': { type: 'string' },
      start: { type: 'boolean' },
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
      brief: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });

  const [command] = positionals;
  if (values.help || !command) {
    return {
      usage: 'node scripts/jobs.mjs <command> [--platform 51job] [--input file.json] [--data-dir path]',
      doctor: 'doctor [--platform 51job|boss|liepin|zhaopin] [--local]',
      read: [...readers],
      write: [...writers,'access-step'],
      maintenance: ['backup', 'backups', 'restore --input file.json'],
    };
  }
  if (positionals.length !== 1) throw new Error('每次执行一个命令');
  if (values.brief && command !== 'profile') throw new Error('--brief 只用于读取精简档案');

  const selected = [...new Set((values.platform ?? []).map(platformId))];
  const runId = resolveRunId(values['run-id']);
  const directory = dataDirectory((runId ? process.env.JOBTRAIL_DATA_DIR : null) ?? values['data-dir']);
  if (runId && ['backup','restore','outbound-save','grant-save','account-save','prefs-save','manual-apply-save','automation-save','intervals-save','access-resume','company-save','resume-save','resume-restore','thread-save'].includes(command)) {
    throw new Error('定时执行期间不能修改计划、账号、授权或档案');
  }
  if (command === 'doctor') {
    if (runId && !values.local) throw new Error('自动求职只用 doctor --local，在受限访问页面核对当前账号');
    return doctor(directory, selected, values.local ?? false);
  }
  if (command === 'access-step') {
    if (selected.length!==1) throw new Error('访问检查需要指定一个平台');
    const { DatabaseSync }=await import('node:sqlite');
    const db=openStore(DatabaseSync,directory,true);
    try { return await accessStep(db,runId,selected[0]); }
    finally { db.close(); }
  }
  if (['backup','backups','restore'].includes(command)) {
    const { backupStore, listBackups, restoreStore } = await import('./backup.mjs');
    if (command === 'backups') return listBackups(directory);
    if (command === 'backup') return backupStore(directory);
    if (!values.input) throw new Error('请提供备份 id 和恢复确认');
    const result = await restoreStore(directory, jsonInput(values.input));
    const { configureLogin } = await import('./scheduler/launcher.mjs');
    try { configureLogin(directory); }
    catch { result.warning = (result.warning ?? '')+'已恢复且计划已暂停，请在系统中检查旧的登录启动项。'; }
    return result;
  }
  if (!writers.has(command) && !readers.has(command)) throw new Error(`未知命令 ${command}`);
  if (selected.length > 1 && command !== 'opportunities') throw new Error('该命令一次使用一个平台');

  if (writers.has(command) && !values.input) throw new Error('写入命令需要 --input 指定 UTF-8 JSON 文件');
  const input = values.input ? jsonInput(values.input) : {};
  if (command === 'automation-save' && values.start) {
    const { checkPlanLogin } = await import('./scheduler/executor.mjs');
    await checkPlanLogin(input);
  }
  const savingReport = ['search-report', 'apply-report'].includes(command) && Object.hasOwn(input ?? {}, 'roundId');
  const writing = writers.has(command) || savingReport;
  const { DatabaseSync } = await import('node:sqlite');
  const db = openStore(DatabaseSync, directory, writing);
  const [platform] = selected;
  try {
    // All reads in one CLI response see the same committed SQLite snapshot.
    if (!writing) db?.exec('BEGIN');
    const context = runId && command !== 'finish' ? runContext(db, runId) : null;
    if (context) {
      if (platform && !context.scope.platforms.includes(platform)) throw new Error('平台不在本轮计划内');
      if ((command === 'search-report' && input?.override != null) ||
          (['profile','jobs','favorites'].includes(command) && Object.keys(input ?? {}).length)) {
        throw new Error('自动求职只使用已保存的偏好');
      }
      if (['boss-interviews-save','interview-save'].includes(command) && !context.run.scopes.includes('interviews')) {
        throw new Error('本轮未开启面试登记');
      }
      if (command === 'sync-save' && !context.run.scopes.includes(input.scope)) throw new Error('不在本轮同步范围内');
      if (writing) for (const row of Array.isArray(input) ? input : [input]) {
        const id = command === 'boss-interviews-save' ? 'boss' : row.platform;
        if (id && (!context.scope.platforms.includes(id) || (row.account && row.account !== context.plan.accounts[id]))) {
          throw new Error('平台或账号不在本轮计划内');
        }
      }
    }
    switch (command) {
      case 'revision': return {dataRevision:dataRevision(db)};
      case 'automation': return automationStatus(db);
      case 'outbound': return outboundStatus(db);
      case 'outbound-save': return saveOutbound(db,input);
      case 'intervals': return intervals(db);
      case 'intervals-save': return saveIntervals(db,input);
      case 'access-resume': {
        resumePlatform(db,input);
        return {resumed:input.resumePlatform};
      }
      case 'run-log': return readActivity(db,{runId:runId ?? input.runId,after:input.after});
      case 'activity-save': return reportStep(db,runId,input);
      case 'automation-save': {
        const status = saveAutomation(db,input);
        if (values.start) {
          const { launchWorker, configureLogin } = await import('./scheduler/launcher.mjs');
          launchWorker(directory);
          configureLogin(directory);
        }
        return status;
      }
      case 'review-save': return saveReview(db,input,runId);
      case 'review-item': {
        if (!context?.run.reviewId) throw new Error('本轮没有确认的操作');
        const item=pendingReviews(db,context.plan).find(r=>r.id===context.run.reviewId && !r.dismissed && r.approved);
        if (!item || !context.scope.platforms.includes(item.platform)) throw new Error('确认已失效，请停止');
        return item;
      }
      case 'schedule-plan': {
        if (platform) throw new Error('定时任务请用 --input 中的 platforms 指定平台');
        return context ? schedulePlan(context.profile, context.scope, {dashboardRun:true}) : schedulePlan(readProfile(db), input);
      }
      case 'profile': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('本轮条件应为 JSON 对象');
        if (context && !values.brief) return context.profile;
        return readProfile(db, values.input ? input : undefined, { brief:values.brief, editable:!context });
      }
      case 'greeting-draft': return greetingDraft(db,input);
      case 'draft-save': {
        if (context && (!context.run.scopes.includes('messages') || !context.scope.platforms.includes(input.platform)
            || input.account !== context.plan.accounts[input.platform])) throw new Error('草稿不在本轮范围内');
        return saveDraft(db,input);
      }
      case 'drafts': {
        const platforms = context ? context.scope.platforms : [platform];
        return platforms.filter(id=>!platform || id===platform).flatMap(id=>
          listDrafts(db,id,context?.plan.accounts[id] ?? values.account,values.thread));
      }
      case 'chat-save': return saveChat(db,input,runId);
      case 'chats': {
        const all = chats(db,platform,values.account,values.thread);
        return all.filter(t=>!values.company || [t.company,t.chatCompany].some(name=>name?.includes(values.company)))
          .map(({messages,...meta})=>values.thread ? {...meta,messages} : meta);
      }
      case 'prefs-preview': {
        const { before, after, search, exclusions } = previewSelection(db, input);
        return { before, after, search, exclusions };
      }
      case 'search-report': {
        if (savingReport) return saveRoundReport(db, 'search', input, runId);
        return searchReport(db, input);
      }
      case 'apply-report': {
        if (savingReport) return saveRoundReport(db, 'apply', input);
        return applyReport(db, input);
      }
      case 'favorites':
      case 'jobs':
        return listCurrentJobs(db, platform, input, values.job ?? [], command === 'favorites');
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
      case 'match-save': return saveMatches(db, input, runId);
      case 'thread-save': return saveThreadSettings(db, input);
      case 'sync-save': return recordSync(db, input, runId);
      case 'interview-save': {
        return transaction(db,()=>{
          const result=registerInterview(db,input);
          recordActivity(db,runId,'interview',input.platform);
          return result;
        });
      }
      case 'boss-interviews-save': return syncBossInterviews(db, input,runId);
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
      case 'prefs-save': {
        const {versions,...changes} = input;
        return savePreferences(db,changes,versions ?? null);
      }
      case 'manual-apply-save': {
        if (!input || Object.keys(input).some(k=>!['mode','versions'].includes(k)) || !Object.hasOwn(input, 'mode')) {
          throw new Error('请传入投递方式 mode 和 profile 返回的 versions');
        }
        return saveManualApply(db,input.mode,input.versions ?? null);
      }
      case 'resume-save': {
        requiredString(input.content, '已确认的简历正文');
        return saveResume(db,directory,{...input,currentId:input.currentId ?? null});
      }
      case 'grant-save': return saveGrant(db, input);
      case 'account-save': return saveActiveAccount(db, input);
      case 'jobs-save': return saveJobs(db, input);
      case 'search-start': return startSearch(db, input,runId);
      case 'search-batch': return saveSearchBatch(db, input,runId);
      case 'search-assess': return assessSearch(db, input,runId);
      case 'search-status':
        return searchStatus(db, input,runId);
      case 'search-finish': return finishSearch(db, input,runId);
      case 'opportunities': {
        if (context && (context.run.reviewId || !context.scope.tasks.includes('jobs') || !context.scope.platforms.length || input.override ||
            selected.some(id => !context.scope.platforms.includes(id)))) throw new Error('请按本轮找岗范围读取机会池');
        return listOpportunities(db, selected.length ? selected : context?.scope.platforms ?? [], input);
      }
      case 'reserve': return await reserveForExecution(db,input,runId);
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
      case 'pending': return pendingActions(db, {...values, platform}, context);
      case 'messages-save': return saveMessages(db, input,runId);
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
  process.stdout.write(JSON.stringify({ error: error.message,
    ...(error.conflicts ? {status:error.status,conflicts:error.conflicts} : {}) }) + '\n');
  process.exitCode = 1;
}
