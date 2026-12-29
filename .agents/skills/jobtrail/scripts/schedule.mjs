import { choice, platformId, stringList } from './core.mjs';

const steps = { messages: 'reply', followups: 'followup', jobs: 'apply' };

// Recompute on every run. Only scope, never account details or a grant snapshot,
// belongs in the scheduler's saved prompt.
export function schedulePlan(profile, input, { dashboardRun = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('定时任务参数应为对象');
  for (const key of Object.keys(input)) {
    choice(key, ['tasks', 'platforms', 'send'], '定时任务参数');
  }
  const tasks = stringList(input.tasks ?? Object.keys(steps), '任务');
  if (!tasks.length) throw new Error('请至少选择一项任务');
  for (const task of tasks) choice(task, Object.keys(steps), '任务');
  const send = stringList(input.send ?? [], '发送范围');
  const allowed = tasks.map(task => steps[task]);
  if (tasks.includes('jobs')) allowed.push('greet');
  for (const action of send) choice(action, allowed, '发送范围');
  const platforms = stringList(input.platforms ?? profile.preferences.platforms, '平台').map(platformId);
  if (!platforms.length) throw new Error('请至少选择一个平台');
  const scope = { tasks: Object.keys(steps).filter(task => tasks.includes(task)), platforms, send };
  const checks = platforms.map(platform => {
    const account = profile.activeAccounts.find(item => item.platform === platform)?.account;
    const authorized = send.filter(kind => !profile.outbound?.paused && account && (dashboardRun
      ? kind !== 'greet' || platform === 'boss'
      : profile[kind + 'Grants']?.some(grant => grant.platform === platform && grant.account === account)));
    return { platform, accountKnown: Boolean(account), authorized };
  });
  const prompt = [
    '使用 $jobtrail 执行本次定时求职，按 references/schedule.md 核对当前账号、偏好与授权。',
    '用以下范围重新运行 schedule-plan，按顺序执行其中的任务。' + JSON.stringify(scope),
    dashboardRun
      ? '仅执行本轮 send 与对应账号 checks[].authorized 共同允许的动作。看板本轮授权用 standing 登记，无需另设持续授权。单条确认只处理 review-item 的目标和原文。'
      : '只有 send 明列且当前账号仍有相应持续授权才可发送，逐次使用 standing 登记。其他事项列入待办。',
    '使用与手动求职相同的访问间隔，打开页面用 visitPage，翻页或换会话用 access-step，外发用 clickReserved。不要额外等待固定秒数。',
    ...(scope.tasks.includes('messages') ? ['结合会话上下文更新求职进展，区分收到简历、待回复、待澄清、明确拒绝及面试邀请。'] : []),
    ...(scope.tasks.includes('jobs') ? ['常规找岗先用 opportunities 按平台复核本地机会池，再搜新增。按 references/search.md 核对已开聊岗位的投递记录，外发前读 references/application.md。单条确认任务仅处理指定目标。'] : []),
    '汇报本轮变化、未能检查的平台和需要本人处理的事项。',
  ].join('\n');
  return { scope, checks, prompt };
}
