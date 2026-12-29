import { adapter } from '../platforms/index.mjs';
import { missingApplications } from '../platforms/applications.mjs';
import { publicJobUrl } from '../job-links.mjs';
import { saveSearchBatch } from '../search-batch.mjs';
import { transaction } from '../core.mjs';
import { assertActionReference, finishAction, validateDispatch } from '../actions.mjs';
import { saveDraft } from '../drafts.mjs';
import { checkPendingAttempts } from '../outbound.mjs';
import { runContext } from '../scheduler/authorization.mjs';
import { resolveRunId } from '../scheduler/state.mjs';
import { listJobs, saveJobs } from '../listings.mjs';
import { listMessages } from '../messages.mjs';
import { listActions, listHistory } from '../history.mjs';
import { requireStep } from '../scheduler/limits.mjs';
import { accessStep, guardedPage, readBarrier, reserveForExecution, stopAccess, waitForDispatch } from '../access/browser.mjs';
import { assertActiveAccount, readProfile } from '../profile.mjs';
import { actionType, recordActivity } from '../scheduler/activity.mjs';
import { inspectSelected, verifySelectedMessage } from './selected.mjs';

// A view or a missing local record cannot promote a pending action.
export async function compareApplications(page,db,{platform,account,runId}) {
  const site=adapter(platform);
  const {profile}=checkAccount(db,runId,platform,account);
  const label=profile.activeAccounts.find(a=>a.platform===platform && a.account===account)?.label;
  if (!label || label!==await site.identity(page)) throw new Error('无法核对投递记录页面账号');
  const view=await site.applications(page);
  if (!view) return null;
  const known=new Set(listHistory(db,platform,account,[]).filter(r=>r.kind==='apply').map(r=>r.jobId));
  const pending=new Set(listActions(db,platform,account,[]).filter(r=>r.body.kind==='apply' && r.status==='pending').map(r=>r.body.target));
  const rows=view.rows.map(row=>({...row,local:known.has(row.jobId)?'verified':pending.has(row.jobId)?'pending':'unrecorded'}));
  return {...view,rows,proposed:missingApplications(platform,account,{...view,rows})};
}

// For an already opened, account-verified results page. Reads never invoke a send.
export async function collectCandidates(page, db, {platform,account,roundId,batchId,checkpoint,runId,override,selectionLimit}) {
  const {profile}=checkAccount(db,runId,platform,account);
  const site=adapter(platform);
  const label=profile.activeAccounts.find(a=>a.platform===platform && a.account===account)?.label;
  const verifySelection=async()=>{
    const barrier=await page.evaluate(readBarrier);
    if (barrier) stopAccess(db,runId,platform,barrier);
    if (!label || await site.identity(page)!==label) throw new Error('无法核对分栏搜索页账号');
  };
  let selected=false;
  const {jobs,unrecognized,warning} = await site.listings(page,{
    limit:selectionLimit ?? (runId==null ? Infinity : 4),
    beforeSelect:async()=>{
      await accessStep(db,runId,platform);
      await verifySelection();
      selected=true;
    },
  });
  if (selected) await verifySelection();
  else if (warning) {
    const barrier=await page.evaluate(readBarrier);
    if (barrier) stopAccess(db,runId,platform,barrier);
  }
  checkAccount(db,runId,platform,account);
  const batch = saveSearchBatch(db,{platform,account,roundId,batchId,checkpoint,jobs,override,missingId:unrecognized},runId);
  if (batchId!=null) return { ...batch,unrecognized,warning };
  return { ...batch, unrecognized, warning, observed:[...jobs.map(job=>job.id),...Array(unrecognized).fill(null)] };
}

export async function collectCandidateDetail(page, db, {platform,account,id,runId}) {
  checkAccount(db,runId,platform,account);
  const job = listJobs(db,platform,{},[id])[0];
  if (!job) throw new Error('请先收录列表岗位');
  const guarded=guardedPage(page,db,platform,runId);
  const result = await adapter(platform).detail(guarded,job);
  if (['verification','login'].includes(result.status)) {
    stopAccess(db,runId,platform,result.status==='login'?'login':'blocked');
  }
  checkAccount(db,runId,platform,account);
  if (result.patch) saveJobs(db,[{...result.patch,platform,id}]);
  return result.status;
}

function checkAccount(db,id,platform,account) {
  if (id==null) {
    assertActiveAccount(db,platform,account);
    return {profile:readProfile(db),plan:null};
  }
  const context = runContext(db,id);
  if (!context.scope.platforms.includes(platform) || context.plan.accounts[platform]!==account) throw new Error('账号或平台已变化');
  return context;
}

function currentPage(spec) {
  const selected = document.querySelector('[data-thread-id].selected, [aria-current=true][data-thread-id]');
  // The focused input on a job page may be a search box. Require a unique
  // visible greeting preview/editor for first contact.
  const greetings = spec.contact ? [...document.querySelectorAll(
    '[data-greeting-text],textarea[placeholder*="招呼"],[contenteditable=true][aria-label*="招呼"],.greeting-preview'
  )].filter(el => el.getClientRects().length) : [];
  const editor = spec.contact ? (greetings.length === 1 ? greetings[0] : null)
    : document.querySelector('textarea:focus,[contenteditable=true]:focus,.chat-input textarea,.chat-input [contenteditable=true],.chat-conversation [contenteditable=true]');
  const identities=new Set([...document.querySelectorAll(spec.identity)]
    .filter(n=>n.getClientRects().length).map(n=>n.innerText?.trim()).filter(Boolean));
  return { href:location.href, threadId:selected?.getAttribute('data-thread-id'),
    text:(editor?.value ?? editor?.innerText ?? '').trim(),
    identity:identities.size===1 ? [...identities][0] : null, ambiguousIdentity:identities.size>1,
    blocked:/安全验证|滑动验证|登录后查看|请先登录|人机验证|访问受限/.test(document.title+' '+document.body.innerText.slice(0,1000)),
    limited:/访问过于频繁|操作过于频繁|Too Many Requests/i.test(document.title+' '+document.body.innerText.slice(0,300)) };
}

// Standing grants and worker runs may only use the adapter's native evidence.
// A selected action without a manual inspection keeps this stricter path.
function inspectStrict({site,action,label,current,controls,live,anchored}) {
  const {kind,platform} = action;
  const allowed = kind==='apply' ? site.spec.apply : kind==='contact' ? site.spec.greet : ['发送'];
  if (!allowed?.includes(label) || controls.filter(x=>x===label).length!==1) throw new Error('无法唯一核对可用操作');
  if (kind==='apply' && controls.some(c=>site.spec.selectedApply?.includes(c))) {
    throw new Error('页面同时存在额外同意事项，请先核实当前岗位的投递范围');
  }
  if (kind==='message') {
    if (live?.readOnly) throw new Error('页面仅可核对消息内容，缺少原生会话或消息编号');
    if (anchored && (!live?.id || !live.direction || (platform !== 'boss' && live.threadId !== action.target))) {
      throw new Error('无法核对页面最新消息，请保留草稿并核对原会话');
    }
    const identified = anchored && platform === 'boss' ? Boolean(live?.id) : current.threadId===action.target;
    if (!identified || current.text!==action.text) throw new Error('当前会话或文案与登记不符');
  } else {
    const jobId=action.jobId ?? action.target;
    if (!publicJobUrl(current.href,platform,jobId) || controls.some(c=>['已申请','已投递','继续沟通','继续聊','沟通中'].includes(c))) {
      throw new Error('岗位不一致或已处理');
    }
    if (kind==='contact' && current.text!==action.text) throw new Error('无法核对首次招呼原文，停止开聊');
  }
  return {selector:'text='+JSON.stringify(label)};
}

// Use the editor of the already selected conversation. Preserve the local copy
// before any page interaction, including a failed fill or interrupted run.
export async function sendReply(page,db,input,{editor,manual,runId}={}) {
  runId = resolveRunId(runId);
  const {platform,account,threadId,operation,text} = input;
  if (!operation?.startsWith('reply:')) throw new Error('回复需要最新来信标识');
  if (typeof editor!=='string' || !editor.trim()) throw new Error('请指定原会话的编辑器');
  checkAccount(db,runId,platform,account);
  const result = await reserveForExecution(db,{...input,kind:'message'},runId);
  if (!result.proceed) return result;
  const {id,actionUid} = result;
  try {
    saveDraft(db,{...input,reason:'待核对当前会话及发送授权'});
    const site = adapter(platform);
    const latest = listMessages(db,platform,account,threadId).at(-1);
    const live = await site.latestMessage(page);
    if (!latest || latest.direction!=='incoming' || operation!=='reply:'+latest.id ||
        live?.direction!=='incoming' || live.id!==(latest.sourceId ?? latest.id) ||
        (platform!=='boss' && live.threadId!==threadId)) throw new Error('页面最新来信与登记不符');
    const {profile} = checkAccount(db,runId,platform,account);
    const label = profile.activeAccounts.find(a=>a.platform===platform && a.account===account)?.label;
    if (!label || await site.identity(page)!==label) {
      throw new Error('页面账号未核实');
    }
    const target = await page.evaluate(selector=>{
      const nodes = [...document.querySelectorAll(selector)].filter(n=>n.getClientRects().length);
      const node = nodes[0];
      if (nodes.length!==1 || !node.matches('textarea,[contenteditable=true]')) return null;
      return (node.value ?? node.innerText).trim();
    },editor);
    if (target===null || (target && target!==text)) throw new Error('无法唯一核对输入框或已有其他文案');
    if (!target) await page.fill(editor,text);
    return await clickReserved(page,db,{id,actionUid,runId,label:'发送',manual});
  } catch (error) {
    const row = db.prepare('SELECT body,status FROM actions WHERE id=?').get(id);
    const saved = row && JSON.parse(row.body);
    if (row?.status==='pending' && saved.actionUid===actionUid && !saved.dispatchedAt && !saved.verifyOnly) {
      finishAction(db,{id,actionUid,status:'failed',evidence:'未点击：'+error.message});
    }
    throw error;
  }
}

// Manual and automatic actions must match the reservation's execution mode.
// A timeout or navigation error leaves it pending for subsequent verification.
export async function clickReserved(page, db, input) {
  let {id,actionUid,runId,label,manual} = input;
  runId = resolveRunId(runId);
  const lookup = db.prepare("SELECT body FROM actions WHERE id=? AND status='pending'");
  const row = lookup.get(id);
  if (!row) throw new Error('没有待执行动作');
  const action = JSON.parse(row.body);
  assertActionReference(action,input);
  if (action.verifyOnly || !actionUid) throw new Error('旧动作仅可核实回执，不能重新点击');
  const {platform,account,kind}=action;
  const confirmAttachment = kind==='resume_sent' && label==='确定' && action.dispatchedAt && !action.confirmedAt;
  if ((action.automationRunId ?? null)!==(runId ?? null) || (action.dispatchedAt && !confirmAttachment)) throw new Error('动作已尝试或不在本轮');
  checkPendingAttempts(db,platform,id);
  const selected = manual !== undefined;
  if (selected && (runId != null || action.authorization !== 'selected')) {
    throw new Error('仅手动单次授权可使用现场页面核对');
  }
  if (!selected && kind==='resume_sent') throw new Error('会话附件需手动核对页面');
  if (!selected && kind==='contact' && (platform!=='boss' || action.usePlatformGreeting)) {
    throw new Error('此开聊方式需手动核对页面');
  }
  try {
    await dispatchReserved(page, db, {id,runId,label,manual,lookup,row,action,selected,confirmAttachment});
  } catch (error) {
    if (kind==='message' || action.dispatchedAt) {
      const reason = kind!=='message' ? '已尝试点击，请核对原岗位或原会话回执'
        : (action.dispatchedAt ? '点击后结果待核实：' : '点击前核对未通过：') + error.message;
      db.prepare("UPDATE actions SET evidence=?,updated_at=? WHERE id=? AND status='pending' AND body=?")
        .run(reason,new Date().toISOString(),id,action.dispatchedAt ? JSON.stringify(action) : row.body);
    }
    throw error;
  }
  return { id,actionUid,status:'pending', verify:true };
}

async function dispatchReserved(page, db, {id,runId,label,manual,lookup,row,action,selected,confirmAttachment}) {
  const {platform,account,kind}=action;
  await waitForDispatch(db,runId,platform);
  const site = adapter(platform);
  const controls = await site.controls(page);
  const composer = selected && kind==='contact' && label==='发送';
  const current = await page.evaluate(currentPage,{...site.spec,contact:kind==='contact' && !composer});
  if (current.limited || current.blocked) stopAccess(db,runId,platform,current.limited?'limited':'blocked');
  const anchored=kind==='message' && (runId!=null || /^(reply|follow-up|clarify):/.test(action.operation));
  const live = kind==='message' || composer || kind==='resume_sent' ? await site.latestMessage(page,action.operation.startsWith('clarify:')) : null;
  const url = new URL(current.href);
  if (url.protocol!=='https:' || url.port || url.username || url.password || !url.hostname.endsWith('.'+site.spec.domain)) {
    throw new Error('当前操作不在指定平台');
  }
  const context = {site,action,label,current,controls,live,anchored};
  const selection = selected ? await inspectSelected(page,manual,context) : inspectStrict(context);
  const invalid = transaction(db,()=>{
    const {profile,plan}=checkAccount(db,runId,platform,account);
    checkPendingAttempts(db,platform,id);
    const identity=profile.activeAccounts.find(a=>a.platform===platform)?.label;
    const observedIdentity = current.identity || (selected && !current.ambiguousIdentity && manual.identity);
    if (!observedIdentity || identity!==observedIdentity || lookup.get(id)?.body!==row.body) throw new Error('页面账号或动作已变化');
    if (kind==='message') {
      const latest=listMessages(db,platform,account,action.target).at(-1);
      if (anchored && (!latest || action.operation.split(':').slice(1).join(':')!==latest.id)) throw new Error('会话有新消息');
      if (action.operation.startsWith('clarify:') && (runId || platform!=='boss' || !action.jobId || latest?.direction !== 'outgoing')) {
        throw new Error('只允许在末条为我方发信的指定原会话中核实岗位条件');
      }
      if (!anchored && (latest || live || selection.chat?.latest || selection.observed?.last)) throw new Error('已有聊天记录，请先核实最新消息再回复');
      if (!anchored && current.threadId !== action.target) throw new Error('首次开聊请按岗位登记 contact 或核对原生会话编号');
      if (selected) verifySelectedMessage(manual,selection,live,latest);
      if (live?.id && (live.id!==(latest.sourceId ?? latest.id) || live.direction!==latest.direction)) {
        throw new Error('页面最新消息与本地会话不一致，请先同步');
      }
    }
    try {
      validateDispatch(db,id,action,runId);
    } catch (error) {
      // A failed second check closes the reservation before the confirmation click.
      const evidence = confirmAttachment ? '已点击发简历，未点击确定，' : '未点击，';
      db.prepare("UPDATE actions SET status='failed',evidence=?,updated_at=? WHERE id=?")
        .run(evidence+error.message,new Date().toISOString(),id);
      recordActivity(db,runId,'outcome',platform,{action:actionType(action),status:'failed'});
      return error;
    }
    requireStep(db,plan?.config,runId,platform,'click');
    if (selected) action.manualCheck = {label, evidence:manual.evidence, ...(manual.consent ? {consent:manual.consent} : {})};
    if (confirmAttachment) action.confirmedAt=new Date().toISOString();
    else action.dispatchedAt=new Date().toISOString();
    recordActivity(db,runId,'dispatch',platform,{action:actionType(action)});
    db.prepare('UPDATE actions SET body=?,updated_at=? WHERE id=?').run(JSON.stringify(action),action.confirmedAt ?? action.dispatchedAt,id);
  });
  if (invalid) throw invalid;
  await page.click(selection.selector);
}
