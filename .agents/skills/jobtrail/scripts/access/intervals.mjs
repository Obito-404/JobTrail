import { randomUUID } from 'node:crypto';
import { saveSetting, setting, transaction } from '../core.mjs';

// A single per-installation policy. The automation plan has a separate
// revision so changing the pace cannot restart work or grant permission.
export const fields=Object.freeze({
  pageSeconds:{label:'同平台页面',initial:6,min:2,max:120},
  crossPlatformSeconds:{label:'切换平台',initial:2,min:1,max:60},
  sendSeconds:{label:'同平台发送',initial:30,min:10,max:600},
  jitterSeconds:{label:'随机加时',initial:2,min:0,max:10},
});
const defaults=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.initial]));
const key='accessIntervals';
export const maxNavigationWait=(Math.max(fields.pageSeconds.max,fields.crossPlatformSeconds.max)+fields.jitterSeconds.max)*1000;

function validate(values) {
  if (!values || typeof values!=='object' || Array.isArray(values) ||
    !Object.keys(values).length || Object.keys(values).some(k=>!Object.hasOwn(fields,k))) {
    throw new Error('请指定要调整的访问间隔');
  }
  for (const [k,v] of Object.entries(values)) {
    const f=fields[k];
    if (!Number.isSafeInteger(v) || v<f.min || v>f.max) throw new Error(f.label+(k==='jitterSeconds'?'上限应为 ':'间隔应为 ')+f.min+'–'+f.max+' 秒的整数');
  }
  return values;
}

export function intervals(db) {
  const stored=setting(db,key,null);
  return {revision:stored?.revision ?? null,values:{...defaults,...(stored?validate(stored.values):{})},fields};
}
export function saveIntervals(db,input) {
  return transaction(db,()=>{
    const current=intervals(db);
    if (input?.revision!==current.revision) throw new Error('访问间隔已在别处修改，请重新读取');
    if (input.reset===true && input.values!=null) throw new Error('恢复默认间隔时请勿同时传入自定义秒数');
    const values=input.reset===true ? defaults : {...current.values,...validate(input.values)};
    saveSetting(db,key,{revision:randomUUID(),values});
    return intervals(db);
  });
}

// One shared clock for browser steps across processes and execution modes.
// A reservation is not a click. Each needs its own send clock to prevent
// a batch of delayed, previously reserved submissions going out together.
export function stepWait(db,data,site,platform,kind,now) {
  const gaps=intervals(db).values;
  const sendClock=kind==='click'?'lastClick':'lastReserve';
  const due=(meter,clock,gap)=>{
    if (meter[clock]==null) return 0;
    // An older installation may have timestamps without a sample.
    const jitter=Math.floor((meter[clock+'Sample'] ?? 0)*(gaps.jitterSeconds*1000+1));
    return meter[clock]+gap*1000+jitter;
  };
  const nextSend=kind==='page'?0:due(site,sendClock,gaps.sendSeconds);
  const switchSite=data.lastPlatform!==platform;
  const nextPage=kind==='reserve'?0:Math.max(due(site,'lastPage',gaps.pageSeconds),
    switchSite?due(data,'lastPage',gaps.crossPlatformSeconds):0);
  const wait=Math.max(0,nextPage-Number(now),nextSend-Number(now));
  if (wait>(Math.max(gaps.pageSeconds,gaps.crossPlatformSeconds,gaps.sendSeconds)+gaps.jitterSeconds)*1000) {
    throw new Error('本机时间异常，停止访问');
  }
  return wait;
}
export function markStep(data,site,platform,kind,now) {
  // Sample only on a successful claim. All processes reuse the same draw on
  // rechecks, even if the user adjusts the upper bound while a gap is active.
  const sample=Math.random();
  if (kind!=='reserve') {
    data.lastPage=site.lastPage=+now;
    data.lastPageSample=site.lastPageSample=sample;
    data.lastPlatform=platform;
  }
  if (kind!=='page') {
    const clock=kind==='click'?'lastClick':'lastReserve';
    site[clock]=+now;
    site[clock+'Sample']=sample;
  }
}
