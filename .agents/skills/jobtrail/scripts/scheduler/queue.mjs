import { randomUUID } from 'node:crypto';
import { saveSetting, transaction } from '../core.mjs';
import { readProfile } from '../profile.mjs';
import { schedulePlan } from '../schedule.mjs';
import { readPlan, readState, runTimeout } from './state.mjs';
import { eligiblePlatforms, runScope } from './authorization.mjs';
import { outboundRisk, outboundStatus } from '../outbound.mjs';
import { scopes } from './plan.mjs';
import { currentSlot, slots } from './clock.mjs';
import { beginRound, endRound, holdPlatform, holds, inWindow, limits, traffic, usage } from './limits.mjs';
import { closeReview, jobDecision, pendingReviews } from '../workflows/review.mjs';
import { recordActivity } from './activity.mjs';

const reasons = { account:'账号或求职平台已变化，请重新核对计划', ...holds, closed:'已到结束时间', budget:'本轮已达到访问或发送上限',
  partial:'仅完成部分核对', failed:'核对失败', missing:'未收到同步记录', timeout:'运行超时', cli:'未找到 Codex CLI',
  auth:'请在本机登录 Codex', error:'执行失败，请检查 Codex 和浏览器', interrupted:'服务中断',
  stopped:'计划已暂停或更改', action:'部分发送失败或待核实，请查看投递与沟通',
  skipped:'已确认的操作未执行，请重新核对岗位或会话' };

// Called inside recordSync's transaction. A later manual sync must not overwrite a run's receipt.
export function recordRunSync(db, id, info) {
  const state = readState(db);
  const plan = readPlan(db);
  const run = state.runs[0];
  if (run?.id !== id || run.status !== 'running' || plan?.revision !== run.revision
      || !run.selected.includes(info.platform) || plan.accounts[info.platform] !== info.account
      || !run.scopes.includes(info.scope)) throw new Error('不在本轮同步范围内');
  if (Object.hasOwn(holds,info.status)) {
    holdPlatform(db,info.platform,info.status,new Date(),info.retryAfterSeconds);
    (run.halted ??= {})[info.platform]=info.status;
  }
  const key=info.platform+'/'+info.scope;
  const status=run.halted?.[info.platform] ?? info.status;
  if (run.receipts[key]!==status) recordActivity(db,id,'sync',info.platform,{scope:info.scope,status});
  run.receipts[key]=status;
  saveSetting(db, 'automationState', state);
}

function settle(db, state, run, plan, now, error) {
  const stopped = plan?.revision !== run.revision;
  const counts = db.prepare("SELECT platform,kind,status,count(*) AS n FROM actions WHERE json_extract(body,'$.automationRunId')=? GROUP BY platform,kind,status").all(run.id);
  run.finishedAt = now.toISOString();
  run.results = [];
  for (const platform of run.platforms) {
    for (const scope of run.scopes) {
      const receipt = run.receipts[platform + '/' + scope] ?? run.halted?.[platform];
      const unverified = counts.some(row => row.platform === platform && row.status !== 'verified'
        && (row.kind === 'apply' || row.kind === 'contact' ? 'jobs' : 'messages') === scope);
      // Sync confirms the read only. An approved send also requires its own receipt.
      const noAction = run.reviewId && !counts.length;
      const status = !run.selected.includes(platform) ? 'account' : Object.hasOwn(holds,receipt) ? receipt : unverified ? 'action'
        : noAction && receipt === 'complete' ? 'skipped'
        : receipt ?? (stopped ? 'stopped' : error ?? 'missing');
      const result = { platform, scope, status, reason: reasons[status] };
      run.results.push(result);
      if (status!=='complete' && run.receipts[platform+'/'+scope]!==status && !run.halted?.[platform]) {
        recordActivity(db,run.id,'sync',platform,result,now);
      }
      if (stopped) continue;
      state.issues = state.issues.filter(i => i.platform !== platform || i.scope !== scope);
      if (status !== 'complete') state.issues.push(result);
    }
  }
  const n = run.results.filter(r => r.status === 'complete').length;
  run.status = stopped ? 'stopped' : n === run.results.length ? 'complete' : n ? 'partial' : 'failed';
  const data=endRound(db,run,now);
  if (run.reviewId) closeReview(db,run.reviewId);
  else if (!stopped) scheduleRetries(db,state, run, plan, data, now);
  if (!stopped && run.tasks.includes('progress') && !run.reviewId) {
    state.checkpoints ??= {};
    for (const platform of run.platforms) {
      const ok = run.results.filter(r => r.platform === platform).every(r => r.status === 'complete');
      if (!ok || (run.delegated ?? run.selected).includes(platform)) delete state.checkpoints[platform];
      if (ok && run.checkpoints?.[platform]) state.checkpoints[platform] = run.checkpoints[platform];
    }
  }
  delete run.batch;
  delete run.checkpoints;
  delete run.receipts;
  run.sent = counts.filter(row => row.status === 'verified').reduce((sum, row) => sum + row.n, 0);
  run.pending = counts.filter(row => row.status === 'pending').reduce((sum, row) => sum + row.n, 0);
  recordActivity(db,run.id,'finish',null,run,now);
  saveSetting(db, 'automationState', state);
  return run;
}

export function finishRun(db, id, error, now = new Date()) {
  return transaction(db, () => {
    const state = readState(db);
    const run = state.runs[0];
    if (run?.id !== id || run.status !== 'running') return null;
    return settle(db, state, run, readPlan(db), now, error);
  });
}


// SQLite holds at most one pending item per platform and task. Failures never replay
// a send. Each retry re-reads the platform and checks pending/verified actions.
const transient = new Set(['failed','missing','timeout','interrupted','error','partial']);
function enqueue(state, item) {
  state.pending ??= [];
  const previous = state.pending.find(t => t.platform === item.platform && t.task === item.task);
  if (!previous) state.pending.push(item);
  else if (item.after < previous.after || item.attempt === 0) Object.assign(previous, item);
}

function scheduleRetries(db,state,run,plan,data,now) {
  const notified=new Set();
  for (const row of run.results) {
    const site=data.sites[row.platform];
    // Older interrupted runs may predate the access counters. A future
    // scheduled slot can inspect those platforms without replaying the run.
    if (!transient.has(row.status) || site?.runId!==run.id || site.hold || site.failures>=3) continue;
    const task=row.scope==='jobs'?'jobs':'progress';
    const source=run.batch?.find(t=>t.platform===row.platform && t.task===task);
    const attempt=source?.attempt ?? run.attempt ?? 0;
    if (attempt>=2) continue;
    const after=new Date(Math.max(site.nextAt,site.retryAt));
    const item={platform:row.platform,task,at:source?.at ?? run.startedAt,after:after.toISOString(),attempt:attempt+1};
    if (currentSlot(plan.config,item,after)) {
      enqueue(state,item);
      if (!notified.has(row.platform)) recordActivity(db,run.id,'retry',row.platform,{minutes:Math.ceil((after-now)/60000)},now);
      notified.add(row.platform);
    }
  }
}

function collectDue(state, plan, now) {
  const minute = Math.floor(+now/60_000)*60_000;
  // Collect slots that passed while the browser was busy, without replaying a day offline.
  const since = Math.max(Date.parse(plan.savedAt)-59_999, Math.min(minute, Date.parse(state.lastTick ?? plan.savedAt)), minute-runTimeout);
  for (const [at, tasks] of slots(plan.config, now)) {
    if (Date.parse(at) < since || Date.parse(at) > minute) continue;
    for (const task of tasks) {
      if (state.last[task] && state.last[task] >= at) continue;
      for (const platform of plan.config.platforms) enqueue(state, {platform, task, at, after:at, attempt:0});
      state.last[task] = at;
    }
  }
  state.lastTick = now.toISOString();
}

export function runPrompt(profile, plan, run, selected = run.selected) {
  const { config } = plan;
  const scope = runScope(profile,plan,run,selected);
  const prompt = schedulePlan(profile, scope, { dashboardRun:true }).prompt + '\n' + [
    '本轮来自看板自动求职。运行 ID 为 ' + run.id + '。每次 jobs.mjs 命令必须带 --run-id ' + run.id + '，从本 Skill 目录运行。',
    '请先读取当前工作目录的 SKILL.md 和 references/schedule.md。只执行本轮，禁止创建计划或改授权，按看板执行流程操作。',
    '按 references/schedule.md 的运行日志说明，在各平台开始搜索、比对、会话核对和面试处理时用 activity-save 报告步骤。只用规定的枚举，不写思考过程、个人资料或原文。',
    '本轮只用受限访问接口，先读 references/schedule.md 的访问保护。每次打开页面、翻页或切会话用 visitPage 或 access-step，禁止直接导航、后台并行访问和额外在线 doctor。外发只用 clickReserved。',
    '逐平台串行操作。页面操作次数不设上限，单平台本轮最多 '+limits.sendsPerRun+' 次发送。访问和发送使用与手动 Skill 共用的 intervals，交由脚本等待。达到上限写 budget 后结束该平台。出现登录、验证、限流立即写 login、blocked、limited 并停止该平台，禁止循环重试。',
    '每个平台分别用 sync-save 记录以下范围（无变化和失败也记录）' + JSON.stringify(run.scopes) + '。遇阻跳过继续其他平台。',
    run.scopes.includes('interviews') ? '同步并登记已确认的面试，不代替用户接受邀约。' : '本轮跳过面试同步和登记。',
    config.jobs.limit != null && scope.send.some(kind=>kind==='apply' || kind==='greet')
      ? '所有平台每日自动投递和主动开聊合计上限 ' + config.jobs.limit + '。' : '',
    scope.tasks.includes('jobs') && !run.reviewId ? '按 references/search.md 分批复核本地机会，再用 search-start 或 search-status 增量搜岗。用 search-assess 保存本批核对结果，汇报剩余原因。' : '',
    scope.tasks.includes('messages') ? '拟好回复立即用 draft-save 保存原文及原因。获准且有原生编号的用 sendReply 直接登记、填入和点击，核验失败保留草稿，结果不明只核实。' : '',
    profile.outbound.paused ? '已暂停所有外发。仅搜岗、同步和保存草稿，不登记或点击，不自行恢复。' :
      scope.send.length ? '本轮已授权的动作在核对通过后直接登记、执行并核实，无需再次确认。遇阻说明具体原因，继续处理其他获准事项。' : '',
    scope.send.includes('greet') ? '只对符合投递条件且没有历史的 BOSS 岗位按首次开聊流程处理。' : '不得主动新开聊。',
    run.reviewId ? '只执行用户已确认的一条操作。用 review-item 读取目标与原文，先核实页面，内容或对象变化立即跳过。禁止扩大范围。' :
      config.mode === 'review' ? '只准备候选及回复、跟进草稿，使用 review-save 保存给用户确认，严禁自动发送。' : '',
    run.attempt ? '本轮是补查。先核实未确认的动作，不可直接重发。' : '',
    'search-start 和 reserve 每次新请求指定唯一 requestId，重试沿用原值和参数。点击与 finish 必须使用原 id 和 actionUid。',
    !run.reviewId ? '先用 pending 查看本轮范围内未核实的操作。结果不明保留 pending，禁止重发。若平台因待核实外发暂停，仅核对、同步和保存草稿。' : '',
  ].filter(Boolean).join('\n');
  return { id: run.id, prompt };
}

// The transactional claim is shared by all launchers. Keep progress ahead of
// searches, and only merge work that has exactly the same permitted scope.
export function claimRun(db, now = new Date()) {
  return transaction(db, () => {
    const plan = readPlan(db);
    const state = readState(db);
    if (!plan?.config.enabled) return null;
    const current = state.runs[0];
    if (current?.status === 'running') {
      if (Date.parse(current.startedAt)+runTimeout > +now && current.revision===plan.revision) return null;
      settle(db, state, current, plan, now, 'interrupted');
    }
    const was = state.lastTick;
    const before = JSON.stringify([state.last,state.pending]);
    const data=traffic(db,now);
    const allowed = id=>!usage(data,id,now).hold;
    collectDue(state,plan,now);
    state.pending=(state.pending ?? []).filter(t=>{
      if (!allowed(t.platform) || !currentSlot(plan.config,t,now)) return false;
      const site=data.sites[t.platform];
      if (Date.parse(t.at ?? t.after)<site.resumedAt) return false;
      const earliest=Math.max(Date.parse(t.after),site.nextAt ?? 0,site.retryAt ?? 0);
      t.after=new Date(earliest).toISOString();
      return currentSlot(plan.config,t,new Date(earliest));
    });
    const outbound = outboundStatus(db);
    const item = !outbound.paused && inWindow(plan.config,now) && pendingReviews(db,plan,now)
      .find(i=>i.approved && !i.dismissed && allowed(i.platform) && !outboundRisk(db,i.platform).outboundBlocked);
    if (item) {
      const profile=readProfile(db);
      const job=jobDecision(item.kind);
      const run = {id:randomUUID(), revision:plan.revision, status:'running', startedAt:now.toISOString(),
        outboundRevision:outbound.revision, reviewId:item.id, approvedKind:item.kind, tasks:[job?'jobs':'progress'], scopes:[job?'jobs':'messages'],
        platforms:[item.platform], selected:eligiblePlatforms(profile,plan,[item.platform]), receipts:{},attempt:0};
      state.runs=[run,...state.runs.slice(0,49)];
      recordActivity(db,run.id,'start',null,run,now);
      if (!run.selected.length) {
        settle(db, state, run, plan, now);
        return null;
      }
      beginRound(db,data,run,now);
      saveSetting(db,'automationState',state);
      return runPrompt(profile,plan,run);
    }
    const ready = (state.pending ?? []).filter(t => t.after <= now.toISOString());
    if (!ready.length) {
      if (!was || Date.parse(was)+60_000 <= +now || before!==JSON.stringify([state.last,state.pending])) saveSetting(db,'automationState',state);
      return null;
    }
    const tasksFor = platform => ['progress','jobs'].filter(k => ready.some(t => t.platform===platform && t.task===k));
    const first = ready.find(t => t.task==='progress') ?? ready[0];
    const tasks = tasksFor(first.platform);
    const platforms = plan.config.platforms.filter(id=>tasksFor(id).join()===tasks.join());
    const batch = ready.filter(t => platforms.includes(t.platform));
    state.pending = state.pending.filter(t=>!batch.includes(t));
    const profile = readProfile(db);
    const selected = eligiblePlatforms(profile,plan,platforms);
    const run = { id:randomUUID(), revision:plan.revision, status:'running', startedAt:now.toISOString(),
      outboundRevision:outbound.revision, tasks, scopes:scopes(plan.config,tasks), batch, platforms, selected, receipts:{}, attempt:Math.max(...batch.map(b=>b.attempt)) };
    state.runs = [run, ...state.runs.slice(0, 49)];
    recordActivity(db,run.id,'start',null,run,now);
    beginRound(db,data,run,now);
    saveSetting(db, 'automationState', state);
    if (!selected.length) {
      settle(db, state, run, plan, now);
      return null;
    }
    return runPrompt(profile, plan, run);
  });
}
