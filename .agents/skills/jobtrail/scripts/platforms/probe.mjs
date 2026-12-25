import { findTool } from '../os/index.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { adapter } from './index.mjs';
import { loginStatus, closeProbe } from '../platforms.mjs';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../core.mjs';
import { visitPage } from '../access/browser.mjs';
import { maxNavigationWait } from '../access/intervals.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const exec = promisify(execFile);

// The probe only emits fingerprints. Page text, contact names and URLs stay in the browser.
export async function probeInBrowser(platform, includeInterviews, {directory,runId,expectedIdentity}) {
  const site = adapter(platform);
  const { spec } = site;
  const task = await createTaskSpace('JobTrail check '+Date.now()+'-'+Math.random().toString(36).slice(2,7));
  console.log('JOBTRAIL_SPACE '+task.name);
  const page = task.page('p1');
  const finish = result => console.log('JOBTRAIL_PROBE '+JSON.stringify(result));
  const db=openStore(DatabaseSync,directory,true);
  const visit=url=>visitPage(page,db,{runId,platform,url,timeout:12000});
  try {
    await visit(spec.probe);
    await page.waitForFunction(loginStatus,spec,{timeout:4500}).catch(()=>{});
    const status = await site.login(page);
    if (status==='blocked' || status==='needs_login') return finish({status:status==='blocked'?'blocked':'login'});
    if (status!=='signed_in') return finish({status:'unknown'});
    const label=await site.identity(page);
    if (!label) return finish({status:'unknown'});
    const identity = digest(label);
    if (!expectedIdentity || expectedIdentity!==identity) return finish({status:'unknown'});
    const href = spec.chat ?? await page.evaluate(()=>{
      const link = [...document.querySelectorAll('a[href]')].find(a=>a.getClientRects().length &&
        /^(消息|沟通|我的消息|沟通记录)\s*\d*\+?$/.test(a.innerText.trim()));
      return link?.href;
    });
    if (!href) return finish({status:'unknown',identity});
    const url = new URL(href);
    if (url.protocol!=='https:' || !url.hostname.endsWith('.'+spec.domain)) return finish({status:'unknown',identity});
    await visit(url.href);
    await page.waitForSelector(spec.threads,{timeout:4000}).catch(()=>{});
    if (await site.identity(page)!==label) return finish({status:'unknown'});
    const list = await site.conversations(page);
    if (!list || list.unread!==false) return finish({status:'unknown',identity});
    let appointments;
    if (includeInterviews && !site.interviews) return finish({status:'unknown',identity});
    if (includeInterviews && site.interviews) {
      await visit(spec.interviews);
      await page.waitForSelector('.info-primary-interview, .info-primary-noninterview',{timeout:3000}).catch(()=>{});
      if (await site.identity(page)!==label) return finish({status:'unknown'});
      const data = await site.interviews(page);
      if (!data?.active || data.skipped || (!data.rows.length && !data.empty)) return finish({status:'unknown',identity});
      appointments = digest(data.rows);
    }
    return finish({status:'observed',identity,signature:digest([platform,identity,list.rows,appointments,includeInterviews])});
  } catch (error) {
    const user = task.ownership !== 'agent';
    finish({status:user?'user':error.platformStatus ?? (/上限/.test(error.message)?'budget':'failed')});
  } finally { db.close(); }
}

export { closeProbe };

export async function inspectPlatform(platform, account, interviews, signal, context) {
  const module = JSON.stringify(import.meta.url);
  const invoke = code => exec(findTool('ego-browser') ?? 'ego-browser',['nodejs','-e','await (await import('+module+')).'+code],
    {windowsHide:true,timeout:85000+3*maxNavigationWait,signal,maxBuffer:512*1024});
  let stdout;
  try {
    const guard={...context,expectedIdentity:account.label ? digest(account.label) : null};
    ({stdout} = await invoke('probeInBrowser('+JSON.stringify(platform)+','+Boolean(interviews)+','+JSON.stringify(guard)+')'));
  } catch (error) { stdout=error.stdout ?? ''; }
  const value = key => stdout.split(/\r?\n/).find(line=>line.startsWith(key))?.slice(key.length);
  const name = value('JOBTRAIL_SPACE ');
  const result = JSON.parse(value('JOBTRAIL_PROBE ') ?? '{"status":"failed"}');
  if (name && /^JobTrail check \d+-[a-z0-9]+$/.test(name) && result.status!=='user') {
    await invoke('closeProbe('+JSON.stringify(name)+')').catch(()=>{});
  }
  if (result.identity && (!account.label || result.identity!==digest(account.label))) return {status:'unknown'};
  return result;
}
