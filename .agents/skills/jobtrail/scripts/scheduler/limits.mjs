import { choice, platformId, saveSetting, setting, transaction } from '../core.mjs';
import { markStep, stepWait } from '../access/intervals.mjs';
import { readPlan, readState } from './state.mjs';
import { recordActivity } from './activity.mjs';

// Local safeguards, independent of any platform's own restrictions. Keep the
// meters outside the plan so a restart, edit or account change cannot reset them.
export const limits = Object.freeze({
  intervalMinutes:15, roundsPerDay:32, pagesPerRun:null, pagesPerDay:null,
  sendsPerRun:30, sendsPerDay:200,
});
export const defaultHours = { start:'08:00', end:'22:00' };
export const holds = { login:'请重新登录', blocked:'请先完成人工验证', limited:'平台限制访问，请稍后手动核对' };
const key = 'automationTraffic';
const day = now => [now.getFullYear(),now.getMonth()+1,now.getDate()].join('-');
const hm = now => [now.getHours(),now.getMinutes()].map(n=>String(n).padStart(2,'0')).join(':');
export const inWindow = (config, now) => {
  const {start,end}=config.activeHours ?? defaultHours;
  return hm(now)>=start && hm(now)<=end;
};
export function closingTime(config, now) {
  const end=new Date(now);
  const [h,m]=(config.activeHours ?? defaultHours).end.split(':').map(Number);
  end.setHours(h,m+1,0,0);
  return +end;
}

export function traffic(db, now) {
  const data = setting(db,key,{sites:{}});
  if (data.day!==day(now)) {
    data.day=day(now);
    for (const site of Object.values(data.sites)) Object.assign(site,{rounds:0,pages:0,sends:0});
  }
  return data;
}

function meter(data, platform) {
  return data.sites[platform] ??= {rounds:0,pages:0,sends:0};
}

const pageLimitReached = (count, limit) => limit != null && count >= limit;

export function usage(data, platform, now) {
  const site=meter(data,platform);
  const exhausted=site.rounds>=limits.roundsPerDay || pageLimitReached(site.pages,limits.pagesPerDay);
  return {platform,rounds:site.rounds,pages:site.pages,sends:site.sends,exhausted,
    hold:site.hold,reason:holds[site.hold],heldAt:site.heldAt,
    resumeAfter:site.resumeAfter,canResume:Boolean(site.hold && !(site.resumeAfter>+now)),
    nextAt:Math.max(site.nextAt ?? 0, site.retryAt ?? 0)};
}

// Called inside the transactional queue claim. Approved single actions are
// independent of scheduled slots but still share daily, page and send limits.
export function beginRound(db,data,run,now) {
  for (const id of run.selected) {
    const site=meter(data,id);
    site.rounds++;
    site.runId=run.id;
    site.runPages=site.runSends=0;
    if (!run.reviewId) site.nextAt=+now+limits.intervalMinutes*60_000;
  }
  saveSetting(db,key,data);
}

export function endRound(db,run,now) {
  const data=traffic(db,now);
  run.usage=[];
  for (const id of run.selected) {
    const site=meter(data,id);
    if (site.runId!==run.id) continue;
    run.usage.push({platform:id,pages:site.runPages,sends:site.runSends});
    if (run.reviewId) continue;
    const rows=run.results.filter(r=>r.platform===id);
    site.retryAt=Math.max(site.retryAt ?? 0,+now+5*60_000);
    if (rows.some(r=>['failed','missing','timeout','interrupted','error','partial'].includes(r.status))) {
      site.failures=(site.failures ?? 0)+1;
      const delay=[limits.intervalMinutes,30,120][Math.min(2,site.failures-1)];
      site.retryAt=+now+delay*60_000;
    } else if (rows.every(r=>r.status==='complete')) site.failures=0;
  }
  saveSetting(db,key,data);
  return data;
}

// Called in the same transaction as the platform receipt. No later "complete"
// can clear an observed challenge or an explicit server backoff.
export function holdPlatform(db,platform,status,now=new Date(),retryAfterSeconds=0) {
  const data=setting(db,key,{sites:{}});
  const site=meter(data,platform);
  if (!site.hold || status==='limited') {
    site.hold=status;
    site.heldAt=+now;
  }
  if (status==='limited') site.resumeAfter=Math.max(site.resumeAfter ?? 0,+now+Math.max(7200,retryAfterSeconds)*1000);
  saveSetting(db,key,data);
}

export function resumePlatform(db,{revision,resumePlatform:platform,heldAt},now=new Date()) {
  transaction(db,()=>{
    const plan=readPlan(db);
    const data=traffic(db,now);
    const site=data.sites[platform];
    platformId(platform);
    if ((plan?.revision ?? null)!==revision ||
        !site?.hold || site.heldAt!==heldAt) throw new Error('平台状态已变化，请刷新');
    if (site.resumeAfter>+now) throw new Error('平台仍在限制访问');
    const state=readState(db);
    if (state.runs[0]?.status==='running' && state.runs[0].selected.includes(platform)) throw new Error('本轮尚未结束，请稍后恢复');
    delete site.hold;
    delete site.heldAt;
    delete site.resumeAfter;
    site.failures=0;
    site.resumedAt=+now;
    state.pending=(state.pending ?? []).filter(t=>t.platform!==platform);
    state.issues=state.issues.filter(r=>r.platform!==platform || !Object.hasOwn(holds,r.status));
    saveSetting(db,'automationState',state);
    saveSetting(db,key,data);
  });
}

// The caller holds BEGIN IMMEDIATE. Reservations and actual clicks have
// separate clocks so dispatching delayed reservations cannot create a burst.
export function takeStep(db,config,runId,platform,kind,now=new Date(),preview=false) {
  platformId(platform);
  choice(kind,['page','reserve','click'],'访问操作');
  const data=traffic(db,now);
  const site=meter(data,platform);
  const scheduled=runId!=null;
  if (scheduled && (!runId || site.runId!==runId || !inWindow(config,now))) throw new Error('已超出本轮访问时段');
  if (site.hold) throw Object.assign(new Error(holds[site.hold]+'，本平台已暂停'),{platformStatus:site.hold});
  const page=kind!=='reserve';
  if (pageLimitReached(site.pages,limits.pagesPerDay) || (scheduled && pageLimitReached(site.runPages,limits.pagesPerRun))) {
    throw new Error('已达平台页面访问上限，停止本轮访问');
  }
  if (kind==='reserve' && ((scheduled && site.runSends>=limits.sendsPerRun) || site.sends>=limits.sendsPerDay)) {
    throw new Error('已达平台发送上限，停止本轮发送');
  }
  const waitMs=stepWait(db,data,site,platform,kind,now);
  if (waitMs>0) return waitMs;
  if (preview) return 0;
  if (page) {
    if (scheduled) site.runPages++;
    site.pages++;
    if (kind==='page') recordActivity(db,runId,'page',platform,{pages:site.runPages},now);
  } else {
    if (scheduled) site.runSends++;
    site.sends++;
  }
  markStep(data,site,platform,kind,now);
  saveSetting(db,key,data);
  return 0;
}

export function requireStep(db,config,runId,platform,kind) {
  const wait=takeStep(db,config,runId,platform,kind);
  if (wait) throw Object.assign(new Error('访问过快，请至少等待 '+Math.ceil(wait/1000)+' 秒后再核实，禁止连点'),{waitMs:wait});
}
