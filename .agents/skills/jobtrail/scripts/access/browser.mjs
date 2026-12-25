import timers from 'node:timers/promises';
import { platformId, transaction } from '../core.mjs';
import { platforms } from '../platforms.mjs';
import { runContext } from '../scheduler/authorization.mjs';
import { holds, holdPlatform, takeStep } from '../scheduler/limits.mjs';
import { recordRunSync } from '../scheduler/queue.mjs';
import { recordActivity } from '../scheduler/activity.mjs';

function currentConfig(db,runId,platform) {
  if (runId==null) return null;
  const {plan,scope}=runContext(db,runId);
  if (!scope.platforms.includes(platform)) throw new Error('平台或账号已变更');
  return plan.config;
}

// Timers can resolve just before the wall-clock deadline on Windows.
// Only finish the original wait. A changed policy or a concurrent claim
// still has to pass the usual check, and no browser action is retried.
async function waitForInterval(db,runId,platform,ms) {
  const deadline=Date.now()+ms;
  recordActivity(db,runId,'wait',platform,{seconds:Math.ceil(ms/1000)});
  await timers.setTimeout(ms);
  const remaining=deadline-Date.now();
  if (remaining>0 && remaining<=ms) await timers.setTimeout(remaining);
}

// Sleep outside SQLite. Claim once more under the usual access checks.
async function waitOnce(db,runId,platform,claim) {
  const wait=claim();
  if (!wait) return;
  await waitForInterval(db,runId,platform,wait);
  if (claim()) throw new Error('访问间隔已变化或被占用，请稍后重新核实');
}

export async function waitForDispatch(db,runId,platform) {
  await waitOnce(db,runId,platform,()=>takeStep(db,currentConfig(db,runId,platform),runId,platform,'click',new Date(),true));
}

export async function accessStep(db,runId,platform) {
  await waitOnce(db,runId,platform,()=>transaction(db,()=>
    takeStep(db,currentConfig(db,runId,platform),runId,platform,'page')));
  return {allowed:true,platform};
}

// A paced CLI reservation retries only a rolled-back local transaction.
// Neither the wait nor a retry ever issues a browser click.
export async function reserveForExecution(db,input,runId) {
  const {reserveAction}=await import('../actions.mjs');
  try { return reserveAction(db,input,runId); }
  catch (error) {
    if (!error.waitMs) throw error;
    await waitForInterval(db,runId,input.platform,error.waitMs);
    return reserveAction(db,input,runId);
  }
}

export function stopAccess(db,runId,platform,status,retryAfterSeconds=0) {
  platformId(platform);
  if (!Object.hasOwn(holds,status)) throw new Error('无效的暂停原因');
  transaction(db,()=>{
    if (runId==null) return holdPlatform(db,platform,status,new Date(),retryAfterSeconds);
    const {plan,run}=runContext(db,runId);
    recordRunSync(db,runId,{platform,account:plan.accounts[platform],scope:run.scopes.find(s=>!run.receipts[platform+'/'+s]) ?? run.scopes[0],
      status,retryAfterSeconds});
  });
  throw Object.assign(new Error(holds[status]),{platformStatus:status});
}

// Use the same navigation boundary when a collector already owns the page.
export function guardedPage(page,db,platform,runId) {
  return {
    goto:(url,options)=>visitPage(page,db,{runId,platform,url,timeout:options?.timeout}),
    evaluate:(...args)=>page.evaluate(...args),
    waitForFunction:(...args)=>page.waitForFunction(...args),
  };
}

// Serialized into the visible page. Do not match text from ordinary chat bubbles.
export function readBarrier() {
  const header=document.title+' '+[...document.querySelectorAll('h1,h2,[role=dialog]')].map(e=>e.innerText).join(' ');
  const text=header+' '+(document.body?.innerText ?? '').slice(0,250);
  if (/^\s*(?:HTTP\s*)?429\b|Too Many Requests|访问过于频繁|操作过于频繁|访问频繁|请求过于频繁|请求频率过高/i.test(text)) return 'limited';
  if (location.hostname==='safe.liepin.com' || /captcha|security-check/.test(location.pathname)
    || /安全验证|访问受限|滑动验证|人机验证|身份验证|访问异常|403 Forbidden/.test(text)) return 'blocked';
  if (/^\/(?:c\/|web\/user\/)?(?:login|signin)(?:[./]|$)/i.test(location.pathname)
    || /请先登录|登录后查看/.test(header)) return 'login';
  return null;
}

export async function visitPage(page,db,{runId,platform,url,timeout=15000,loginProbe=false}) {
  const link=new URL(url);
  const domain=platforms[platform]?.domain;
  if (!domain || link.protocol!=='https:' || link.username || link.password || link.port ||
    !(link.hostname===domain || link.hostname.endsWith('.'+domain))) throw new Error('访问地址不属于本轮招聘平台');
  await accessStep(db,runId,platform);
  let response;
  try { response=await page.goto(link.href,{timeout}); }
  catch (error) {
    if (error.status===429 || /HTTP[^\d]*429\b|Too Many Requests/i.test(error.message)) {
      stopAccess(db,runId,platform,'limited',Number.isSafeInteger(error.retryAfterSeconds)?error.retryAfterSeconds:0);
    }
    if (error.status===403) stopAccess(db,runId,platform,'blocked');
    throw error;
  }
  if (response?.status===429) {
    const retry=response.headers?.get?.('Retry-After') ?? response.headers?.['retry-after'];
    const seconds=/^\d+$/.test(retry) ? Number(retry) : Math.ceil((Date.parse(retry)-Date.now())/1000);
    stopAccess(db,runId,platform,'limited',Number.isSafeInteger(seconds) && seconds>0 ? seconds : 0);
  }
  if (response?.status===403) stopAccess(db,runId,platform,'blocked');
  const barrier=await page.evaluate(readBarrier);
  if (barrier && !(loginProbe && runId==null && barrier==='login')) stopAccess(db,runId,platform,barrier);
  return response;
}
