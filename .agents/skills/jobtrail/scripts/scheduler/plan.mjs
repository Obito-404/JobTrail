import { createHash, randomUUID } from 'node:crypto';
import { choice, platformId, saveSetting, stringList, transaction } from '../core.mjs';
import { hasResumeDocument, readProfile } from '../profile.mjs';
import { platforms } from '../platforms.mjs';
import { readPlan, readState } from './state.mjs';
import { nextSlot } from './clock.mjs';
import { defaultHours, limits, traffic, usage } from './limits.mjs';
import { intervals } from '../access/intervals.mjs';
import { pendingReviews } from '../workflows/review.mjs';
import { accountLimit, describeLimit } from '../application-scope.mjs';
import { outboundRisk } from '../outbound.mjs';

const defaultPlan = preferences => ({
  enabled: false, mode: 'observe', activeHours:{...defaultHours}, startAtLogin: false, platforms: preferences.platforms,
  jobs: { enabled: true, days: 'weekdays', times: ['09:00', '14:00'], apply: false, greet: false, limit: null },
  progress: { enabled: true, days: 'daily', start: '09:00', end: '21:00', interval: 60,
    reply: false, followup: false, interviews: true },
});

function validate(value, previousLimit) {
  const flag = v => choice(v, [true, false], '功能开关');
  const days = v => choice(v, ['weekdays', 'daily'], '重复日期');
  const time = v => {
    if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new Error('请填写有效时间');
    return v;
  };
  const { jobs: j = {}, progress: p = {} } = value;
  const selected = stringList(value.platforms, '平台').map(platformId);
  if (!selected.length) throw new Error('请至少选择一个平台');
  if (!flag(j.enabled) && !flag(p.enabled)) throw new Error('请至少开启一项任务');
  const times = stringList(j.times, '找岗时间').map(time).sort();
  if (!times.length || times.length > 24 || times.length !== j.times.length) throw new Error('请填写 1–24 个不重复的找岗时间');
  // Clearing an existing authorization limit requires an explicit null.
  const limit = j.limit === undefined ? previousLimit : j.limit;
  if (limit != null && (!Number.isSafeInteger(limit) || limit < 1)) throw new Error('每日投递上限应为正整数或留空');
  if (time(p.start) > time(p.end)) throw new Error('结束时间不能早于开始时间');
  if (!Number.isInteger(p.interval) || p.interval < limits.intervalMinutes || p.interval > 1440) throw new Error('检查间隔应为 15–1440 分钟');
  const hours=value.activeHours ?? defaultHours;
  const activeHours={start:time(hours.start),end:time(hours.end)};
  if (activeHours.start>=activeHours.end) throw new Error('访问时段须在同一天内，结束时间要晚于开始时间');
  const outside=t=>t<activeHours.start || t>activeHours.end;
  if ((j.enabled && times.some(outside)) || (p.enabled && (outside(p.start) || outside(p.end)))) {
    throw new Error('请将任务时间设在允许访问的时段内');
  }
  const apply = flag(j.apply);
  const greet = flag(j.greet ?? false);
  const reply = flag(p.reply), followup = flag(p.followup);
  const mode = choice(value.mode ?? 'custom', ['observe','review','auto','custom'], '求职模式');
  if (greet && (!apply || !selected.includes('boss'))) throw new Error('主动开聊需要选中 BOSS 直聘和自动投递');
  if (mode === 'observe' && (apply || greet || reply || followup)) throw new Error('只看机会模式不能自动发送');
  if (mode === 'review' && (apply || greet || reply || followup)) throw new Error('确认后发送模式不能自动发送');
  const preset = mode === 'review' ? mode : !apply && !reply && !followup ? 'observe'
    : apply && reply && followup ? 'auto' : 'custom';
  return { enabled: flag(value.enabled), mode: preset, activeHours, startAtLogin: flag(value.startAtLogin ?? false), platforms: selected,
    jobs: { enabled: flag(j.enabled), days: days(j.days), times, apply, greet, limit },
    progress: { enabled: flag(p.enabled), days: days(p.days), start: p.start, end: p.end, interval: p.interval,
      reply, followup, interviews: flag(p.interviews) } };
}

function context(profile) {
  const ids = profile.preferences.platforms;
  const accounts = Object.fromEntries(profile.activeAccounts.map(a => [a.platform, a.account]));
  const key = createHash('sha256').update(JSON.stringify(ids.map(id => [id, accounts[id]]))).digest('hex');
  return { accounts, key, choices: ids.map(id => ({ id, name: platforms[id].name,
    label: profile.activeAccounts.find(a => a.platform === id)?.label ?? '' })) };
}

export function automationStatus(db, now = new Date()) {
  const profile = readProfile(db);
  const { key, choices, accounts } = context(profile);
  const plan = readPlan(db);
  const defaults = defaultPlan(profile.preferences);
  const config = plan ? { ...defaults, ...plan.config, mode: plan.config.mode ?? 'custom',
    jobs: { ...defaults.jobs, ...plan.config.jobs },
    progress:{...defaults.progress,...plan.config.progress,interval:Math.max(limits.intervalMinutes,plan.config.progress.interval)} } : defaults;
  const state = readState(db);
  const data=traffic(db,now);
  const pacing=intervals(db);
  const ids=new Set(config.platforms);
  for (const [id,site] of Object.entries(data.sites)) if (site.hold || site.pages || site.sends) ids.add(id);
  if (db) for (const {platform} of db.prepare("SELECT DISTINCT platform FROM actions WHERE status='pending'").iterate()) {
    ids.add(platform);
  }
  const sites=Array.from(ids,id=>({...usage(data,id,now),...outboundRisk(db,id),name:platforms[id]?.name ?? id}));
  const items = pendingReviews(db,plan,now).filter(i=>!i.dismissed);
  const changed = config.platforms.filter(id => !profile.preferences.platforms.includes(id)
    || (plan?.config.enabled && accounts[id] !== plan.accounts[id]));
  const applicationLimits = choices.map(({id,name})=>({
    platform:id,name,summary:describeLimit(accountLimit(profile,id,accounts[id]))
  })).filter(item=>item.summary);
  return { config, revision: plan?.revision ?? null, accountKey: key, choices, changed, outbound:profile.outbound,applicationLimits,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    followupDays: profile.preferences.followupDays, maxFollowups: profile.preferences.maxFollowups,
    missing: [...profile.search.missing.filter(x => x !== '薪酬范围'), ...(!profile.resumes.some(hasResumeDocument) ? ['简历'] : [])],
    pacing,limits:{...limits,...pacing.values}, sites, next: config.enabled ? nextSlot(config, now, state.last, sites.filter(site=>config.platforms.includes(site.platform))) : null,
    queue: (state.pending ?? []).map(({platform,task,after,attempt}) => ({platform,task,after,attempt})),
    reviews:items.filter(i=>!i.approved && !changed.includes(i.platform)), approved:items.filter(i=>i.approved).length,
    issues: state.issues, runs: state.runs.slice(0, 10) };
}

export function scopes(config, tasks) {
  return [...(tasks.includes('jobs') ? ['jobs'] : []),
    ...(tasks.includes('progress') ? ['messages', ...(config.progress.interviews ? ['interviews'] : [])] : [])];
}

export function saveAutomation(db, input, now = new Date()) {
  return transaction(db, () => {
    const previous = readPlan(db);
    const status = automationStatus(db, now);
    if (input.revision !== status.revision) throw new Error('计划已在别处更新，请刷新后重试');
    const paused = input.pause === true;
    const config = paused ? { ...status.config, enabled: false } : validate(input.config,status.config.jobs.limit);
    if (!paused && input.accountKey !== status.accountKey) throw new Error('账号或求职平台已变化，请刷新后核对');
    const { accounts } = context(readProfile(db));
    if (config.enabled) {
      for (const id of config.platforms) {
        if (!status.choices.some(c => c.id === id)) throw new Error('请先在偏好中选择' + platforms[id].name);
        if (!accounts[id]) throw new Error('请先让助手核对' + platforms[id].name + '账号，或取消勾选该平台');
      }
      if (config.jobs.enabled && status.missing.length) throw new Error('找岗位前请补充' + status.missing.join('、'));
    }
    const state = readState(db);
    state.pending = [];
    state.checkpoints = {};
    saveSetting(db,'automationReviews',[]);
    state.lastTick = now.toISOString();
    const wanted = scopes(config, ['jobs','progress'].filter(k => config[k].enabled));
    state.issues = config.enabled ? state.issues.filter(i => config.platforms.includes(i.platform)
      && wanted.includes(i.scope) && accounts[i.platform] === previous?.accounts[i.platform]) : [];
    saveSetting(db, 'automationState', state);
    saveSetting(db, 'automationPlan', { config, revision: randomUUID(), savedAt: now.toISOString(),
      accounts: config.enabled ? Object.fromEntries(config.platforms.map(id => [id, accounts[id]])) : {} });
    return automationStatus(db, now);
  });
}
