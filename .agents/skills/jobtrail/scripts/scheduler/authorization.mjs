import { readProfile } from '../profile.mjs';
import { readPlan, readState, runTimeout } from './state.mjs';
import { consumeReview, jobDecision } from '../workflows/review.mjs';
import { inWindow } from './limits.mjs';

export function eligiblePlatforms(profile, plan, platforms) {
  return platforms.filter(id => profile.preferences.platforms.includes(id)
    && profile.activeAccounts.some(a => a.platform === id && a.account === plan.accounts[id]));
}

export function scopeFor(config, tasks, selected, approved) {
  if (approved) return { platforms:selected, tasks:jobDecision(approved)?['jobs']:approved==='reply'?['messages']:['followups'], send:[approved] };
  const progress = tasks.includes('progress');
  const jobs = tasks.includes('jobs');
  const follow = progress && (config.progress.followup || config.mode==='review');
  return { platforms: selected,
    tasks: [...(progress ? ['messages'] : []), ...(follow ? ['followups'] : []), ...(jobs ? ['jobs'] : [])],
    send: [...(progress && config.progress.reply ? ['reply'] : []), ...(progress && config.progress.followup ? ['followup'] : []),
      ...(jobs && config.jobs.apply ? ['apply'] : []),
      ...(jobs && config.jobs.apply && config.jobs.greet && selected.includes('boss') ? ['greet'] : [])] };
}

// A dashboard grant only exists for this run. Never add it to the user's general standing grants.
export function runContext(db, id, now = new Date()) {
  const plan = readPlan(db);
  const run = readState(db).runs[0];
  if (!plan?.config.enabled || run?.id !== id || run.status !== 'running' ||
      run.revision !== plan.revision || Date.parse(run.startedAt) + runTimeout <= +now ||
      new Date(run.startedAt).toDateString()!==now.toDateString() || !inWindow(plan.config,now)) {
    throw new Error('自动求职已暂停、变更或本轮已结束');
  }
  const profile = readProfile(db);
  const selected = eligiblePlatforms(profile, plan, run.delegated ?? run.selected);
  const scope = scopeFor(plan.config, run.tasks, selected, run.approvedKind);
  for (const platform of selected) {
    const account = plan.accounts[platform];
    for (const kind of scope.send) {
      if (kind === 'greet' && platform !== 'boss') continue;
      const grants = profile[kind + 'Grants'] ??= [];
      if (!grants.some(g => g.platform === platform && g.account === account)) {
        grants.push({ platform, account, ...(kind === 'apply' || kind === 'greet' ? { maxPerDay: plan.config.jobs.limit, scope: profile.preferences } : {}) });
      }
    }
  }
  return { run, profile, scope, plan };
}

export function authorizeRun(db, id, action, day, input, dispatchId) {
  const { plan, scope, profile, run } = runContext(db, id);
  const kind = action.kind === 'apply' ? 'apply' : action.kind === 'contact' ? 'greet' : action.operation.startsWith('follow-up:') ? 'followup' : 'reply';
  if (action.authorization !== 'standing' || !scope.platforms.includes(action.platform)
    || plan.accounts[action.platform] !== action.account || !scope.send.includes(kind)) throw new Error('超出自动求职授权范围');
  // A review is consumed exactly once, in the reservation transaction. Dispatch
  // rechecks the live run against that same, immutable reservation.
  if (run.reviewId && !dispatchId) consumeReview(db,plan,run.reviewId,action,kind,input);
  if (kind === 'apply' || kind === 'greet') {
    if (kind === 'greet' && action.platform !== 'boss') throw new Error('仅支持 BOSS 直聘主动开聊');
    const used = db.prepare("SELECT count(*) AS n FROM actions WHERE kind IN ('apply','contact') AND status<>'failed' AND local_day=? AND id<>? AND json_extract(body,'$.automationRunId') IS NOT NULL").get(day, dispatchId ?? 0);
    if (used.n >= plan.config.jobs.limit) throw new Error('已达到自动求职每日投递上限');
  }
  if (kind === 'greet' && profile.applyGrants.some(g => g.platform==='boss' && g.account===action.account)) {
    return profile.applyGrants.find(g => g.platform === 'boss' && g.account === action.account);
  }
  return profile[kind + 'Grants'].find(g => g.platform === action.platform && g.account === action.account);
}
