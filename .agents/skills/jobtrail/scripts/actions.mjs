import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { calendarDate, chinaDate, choice, historyKinds, linkedMetadata, now, operationRequest, platformId, requiredString, requiredWebUrl, setting, timestamp, transaction, webUrl } from './core.mjs';
import { saveDraft } from './drafts.mjs';
import { checkOutbound, checkPendingAttempts } from './outbound.mjs';
import { checkApplicationScope } from './application-scope.mjs';
import { activeAccounts, assertActiveAccount, currentResumeRow, effectivePrefs, manualApplyGrant, manualApplyStatus } from './profile.mjs';
import { companyRule, currentApplicationCheck, listJobs, screen } from './listings.mjs';
import { locationContext } from './locations.mjs';
import { threadSettings } from './followups.mjs';
import { listMessages } from './messages.mjs';
import { upsertJobProgress, listPipeline } from './progress.mjs';
import { listProgress, pendingForJob } from './history.mjs';
import { greetingVariant } from './greetings.mjs';
import { applicationDecision } from './review-reasons.mjs';
import { latestSearchObservation } from './round-reports.mjs';
import { canApplyAfterChat } from './lifecycle.mjs';
import { authorizeRun } from './automation.mjs';
import { requireStep } from './scheduler/limits.mjs';
import { readPlan, readState, resolveRunId } from './scheduler/state.mjs';
import { actionType, recordActivity } from './scheduler/activity.mjs';

// An initial chat can be the platform's only application entry point.
function checkTarget(db, job, override, account, verifiedUnsent = false) {
  const preferences = effectivePrefs(db, override);
  const context = locationContext(db);
  const current = listJobs(db, job.platform, override, [job.id])[0];
  const fit = current.screen;
  if (job.availability?.status === 'closed') throw new Error('岗位已下架');
  if (fit.interviewExcluded) throw new Error('按已登记的面试进展跳过该公司');
  if (companyRule(job, effectivePrefs(db))?.mode === 'blocked' || fit.companyMode === 'blocked') {
    throw new Error('公司已列入黑名单');
  }
  const observation = latestSearchObservation(db, current, account);
  const check = currentApplicationCheck(current, observation, preferences, currentResumeRow(db)?.id, { verifiedUnsent });
  const { decision } = check;
  if (decision.status === 'already') throw new Error('搜索记录显示已处理，请先核对简历发送记录');
  if (decision.status === 'excluded') throw new Error('岗位不符合求职条件：' + (decision.reason || fit.reasons.join('、')));
  if (!decision.allowed) {
    const remaining = decision.reviewCategories.filter(label => !preferences.allowReviewCategories.includes(label) || label === '投递状态');
    throw new Error('仍需核实：' + (remaining.join('、') || decision.reason));
  }
  return { preferences, context, current, ...check };
}

function previousAction(db, action) {
  return db.prepare(`
    SELECT id, body, status, evidence FROM actions
    WHERE platform = ? AND account = ? AND kind = ? AND target = ? AND operation = ? AND status <> 'failed'
  `).get(action.platform, action.account, action.kind, action.target, action.operation);
}

function insertAction(db, action, status, evidence = null, time = now()) {
  const { iso, localDay } = time;
  action.actionUid = randomUUID();
  const floor = setting(db,'actionIdFloor',0);
  const row = db.prepare(`
    INSERT INTO actions (id, platform, account, kind, target, operation, body, status, evidence, local_day, created_at, updated_at)
    VALUES (max(?,coalesce((SELECT max(id) FROM actions),0))+1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(floor, action.platform, action.account, action.kind, action.target, action.operation, JSON.stringify(action), status,
    evidence, localDay, iso, iso);
  return Number(row.lastInsertRowid);
}

// A local row number is useful for display, but it is not a receipt identity.
export function assertActionReference(action, input) {
  if (action.actionUid !== input.actionUid) throw new Error('动作 actionUid 不一致或缺失，请用 pending 核对原动作');
  const jobId = action.kind === 'apply' ? action.target : action.jobId;
  const threadId = ['message','resume_sent'].includes(action.kind) || (action.kind === 'contact' && !action.operation)
    ? action.target : action.threadId;
  if (['platform','account','kind'].some(key => input[key] != null && input[key] !== action[key])
    || (input.jobId != null && input.jobId !== jobId)
    || (input.threadId != null && threadId != null && input.threadId !== threadId)) {
    throw new Error('回执的平台、账号或目标与原动作不一致');
  }
}

function existingAction(row, input) {
  const saved = JSON.parse(row.body);
  const result = {id:row.id,actionUid:saved.actionUid,status:row.status,evidence:row.evidence,proceed:false};
  if (input && saved.authorization !== 'history') {
    const changed = ['text','resumeId','onlineResumeVersion','resumeMethod','fileName','latestMessageId','jobId']
      .some(key => input[key] != null && saved[key] != null && input[key] !== saved[key]);
    if (changed || Boolean(input.usePlatformGreeting) !== Boolean(saved.usePlatformGreeting)) {
      throw new Error('同一操作的简历、文案或会话内容已变化，请核对原动作 #' + row.id);
    }
  }
  return result;
}

// An outstanding action on the same job or conversation may be a different
// operation. Never give the blocked request its receipt key.
function blockedByOther(row) {
  return {id:row.id,status:row.status,proceed:false,blockedByOther:true};
}

// Manual searches have their own account-bound permission. Never substitute
// a standing grant or a scheduled run when it is missing or has changed.
function directApplyGrant(db, input, action, runId, dispatchId) {
  if (input.manualApply !== undefined && typeof input.manualApply !== 'boolean') {
    throw new Error('manualApply 应为布尔值');
  }
  if (Object.hasOwn(input, 'manualApplyRevision') && (!dispatchId || !input.manualApply)) {
    throw new Error('手动搜岗授权版本只能由登记生成');
  }
  if (!input.manualApply) return null;
  if (action.kind !== 'apply' || action.authorization !== 'standing' ||
      runId != null || input.runId != null || input.automationRunId != null) {
    throw new Error('手动搜岗直接投递仅限无运行 ID 的 standing 正式投递');
  }
  if (input.manual != null || input.manualCheck != null || input.consent != null) {
    throw new Error('直接投递不能使用手动现场核对或附加同意事项');
  }
  const grant = manualApplyGrant(db, action.platform, action.account);
  if (!grant?.revision || (dispatchId && grant.revision !== input.manualApplyRevision)) {
    const status = manualApplyStatus(db);
    if (status.pausedReason && status.platforms.includes(action.platform)) {
      throw new Error('该账号的直接投递授权仍有效，直投暂停，' + status.pausedReason);
    }
    throw new Error('该账号的手动搜岗直接投递授权缺失或已变化');
  }
  return grant;
}

function prepareAction(db, input, runId, dispatchId) {
  const outboundRevision = checkOutbound(db, dispatchId ? input.outboundRevision ?? null : undefined);
  const kind = choice(input.kind, ['apply','message','contact','resume_sent'], 'kind');
  const attachment = kind === 'resume_sent';
  const action = {
    kind,
    outboundRevision,
    platform: platformId(input.platform),
    account: requiredString(input.account, '已核对的平台账号标识'),
    target: requiredString(kind === 'message' || attachment ? input.threadId : input.jobId, '岗位或会话 ID'),
    operation: kind !== 'message' ? '' : requiredString(input.operation, '本次发送的稳定操作标识'),
    authorization: choice(input.authorization, ['selected', 'standing'], 'authorization'),
  };

  assertActiveAccount(db, action.platform, action.account);
  const manualGrant = directApplyGrant(db, input, action, runId, dispatchId);
  if (manualGrant) {
    action.manualApply = true;
    action.manualApplyRevision = manualGrant.revision;
  }
  const manualSelection = action.authorization === 'selected' && runId == null;
  if (attachment) {
    if (!manualSelection || action.platform !== 'boss' || input.resumeMethod !== 'file') {
      throw new Error('会话附件仅支持手动指定的 BOSS 直聘当前简历');
    }
    action.jobId = requiredString(input.jobId, '原会话关联的岗位 ID');
  }
  if (manualSelection && (input.runId != null || input.automationRunId != null)) {
    throw new Error('手动指定的操作不能携带运行 ID');
  }
  if (input.usePlatformGreeting != null && typeof input.usePlatformGreeting !== 'boolean') {
    throw new Error('usePlatformGreeting 应为布尔值');
  }
  if (input.usePlatformGreeting) {
    if (kind !== 'contact' || !['boss', 'liepin'].includes(action.platform) || !manualSelection) {
      throw new Error('平台默认招呼仅限手动指定的 BOSS 直聘或猎聘首次开聊');
    }
    if (input.text !== undefined || input.greetingStyle != null || input.variant != null) {
      throw new Error('使用平台默认招呼时不能同时指定招呼文案或类型');
    }
  }
  const time = now();
  if (runId && input.override != null) throw new Error('自动求职只使用已保存的偏好');
  const runGrant = runId ? authorizeRun(db, runId, action, time.localDay, input, dispatchId) : null;
  if (runId) action.automationRunId = runId;
  if (input.override != null) {
    if (typeof input.override !== 'object' || Array.isArray(input.override)) throw new Error('本轮条件应为对象');
    action.override = input.override;
  }
  const previous = !dispatchId && previousAction(db, action);
  if (previous) {
    recordActivity(db,runId,'duplicate',action.platform);
    return existingAction(previous,input);
  }
  const newOpportunity = kind !== 'message' || (input.jobId && !/^(?:reply:|follow-up:)/.test(action.operation));
  if (newOpportunity) {
    const target = kind === 'message' || attachment ? input.jobId : action.target;
    const unresolved = pendingForJob(db,action.platform,action.account,target,dispatchId);
    if (unresolved) {
      recordActivity(db,runId,'duplicate',action.platform);
      const prior = JSON.parse(unresolved.body);
      return prior.kind === kind && kind === 'contact' ? existingAction(unresolved,input) : blockedByOther(unresolved);
    }
    if (runId || kind !== 'message') {
      const rows = listPipeline(db,action.platform,action.account,[target],{includeUnlinked:true,excludeActionId:dispatchId});
      if ((kind === 'apply' || attachment) && rows.length === 1 && canApplyAfterChat(rows[0],input.unsentEvidence)) {
        if (attachment && (rows[0].threadId !== action.target || !rows[0].latestMessageId ||
            rows[0].latestMessageId !== input.latestMessageId || rows[0].needsReply !== true)) {
          throw new Error('请核对原会话及最新招聘方来信');
        }
        if (attachment) action.latestMessageId = input.latestMessageId;
        action.unsentEvidence = input.unsentEvidence.trim();
        action.conversation = [rows[0].threadId, rows[0].latestMessageId, rows[0].currentStage];
      } else if (attachment || input.unsentEvidence != null || rows.some(row=>row.applied || row.contacted || row.resumeSent || row.hasConversation || row.interview || row.stage)) {
        throw new Error('该岗位已有投递、沟通或进展，请先核对简历发送记录');
      }
    }
  }
  if (kind === 'message') {
    const unresolved = db.prepare(`
      SELECT id, body, status, evidence FROM actions
      WHERE platform = ? AND account = ? AND kind = 'message' AND target = ? AND status = 'pending' AND id<>?
      ORDER BY id DESC LIMIT 1
    `).get(action.platform, action.account, action.target, dispatchId ?? 0);
    if (unresolved) {
      recordActivity(db,runId,'duplicate',action.platform);
      return blockedByOther(unresolved);
    }
    const followup = action.operation.startsWith('follow-up:');
    const automaticFollowup = followup && action.authorization === 'standing';
    if (automaticFollowup) {
      const grants = setting(db, 'followupGrants', []);
      if (!runGrant && !grants.some(grant => grant.platform === action.platform && grant.account === action.account)) {
        throw new Error('这个平台账号缺少自动跟进授权');
      }
      if (input.override != null) throw new Error('自动跟进使用已保存的间隔和次数');
    }
    const flags = threadSettings(db, { ...action, threadId: action.target });
    if (flags.stopped && (followup || action.authorization === 'standing')) throw new Error('该会话已暂停跟进');
    const entries = listPipeline(db, action.platform, action.account, [], {
      thread: action.target, includeUnlinked: true, override: input.override, excludeActionId: dispatchId,
      selectedReplyJobId: manualSelection && action.operation.startsWith('reply:') ? input.jobId : undefined,
    });
    const item = entries[0];
    if (action.operation.startsWith('clarify:') && (runId || action.platform !== 'boss' ||
        action.authorization !== 'selected' || entries.length !== 1 || !input.jobId ||
        item.jobId !== input.jobId || item.ambiguousThread || item.stopped || item.needsReply ||
        item.interview || !['talking','waiting','unknown'].includes(item.currentStage) ||
        action.operation !== 'clarify:' + item.latestMessageId)) {
      throw new Error('只允许在指定的原会话中核实岗位条件');
    }
    if (input.jobId) {
      const saved = db.prepare('SELECT body FROM jobs WHERE platform=? AND job_id=?').get(action.platform, input.jobId);
      if (saved) {
        const job = JSON.parse(saved.body);
        const rule = companyRule(job, effectivePrefs(db));
        if (rule?.source === 'interview') throw new Error('按已登记的面试进展跳过该公司');
        if (rule?.mode === 'blocked') throw new Error('公司已列入黑名单');
        if (!followup && !action.operation.startsWith('reply:')) {
          const { decision } = checkTarget(db, job, input.override, action.account);
          if (decision.reviewAllowed) action.acceptedReviewCategories = decision.reviewCategories;
        }
      }
    }
    if (entries.some(row => row.interviewExcluded)) throw new Error('按已登记的面试进展跳过该公司');
    if (entries.some(row => row.blocked)) throw new Error('公司已列入黑名单');
    if (followup || action.authorization === 'standing') {
      if (entries.length !== 1 || (input.jobId && item.jobId && input.jobId !== item.jobId)) throw new Error('请核实会话和岗位的关联');
      if (item.stage === 'rejected') throw new Error('对方已明确拒绝');
      if (followup && (!item.followupReady || !item.latestMessageId ||
          action.operation !== 'follow-up:' + item.latestMessageId)) {
        throw new Error(item.followupReason || '请核实会话最新发信');
      }
    }
    if (input.greetingStyle != null) {
      if (followup || action.operation.startsWith('reply:')) throw new Error('招呼类型只用于首次打招呼');
      action.variant = greetingVariant(input.greetingStyle);
      if (/[{}]/.test(input.text)) throw new Error('请先补全招呼里的占位符');
    } else if (input.variant != null) action.variant = requiredString(input.variant, '招呼文案类型');
    if (action.authorization === 'standing' && !followup) {
      const grant = runGrant ?? setting(db, 'replyGrants', []).find(item => item.platform === action.platform && item.account === action.account);
      if (!grant) throw new Error('这个平台账号缺少自动回复授权');
    }
    if (!followup && (action.authorization === 'standing' || (dispatchId && action.operation.startsWith('reply:')))) {
      const messages = listMessages(db, action.platform, action.account, action.target);
      const incoming = messages.at(-1);
      const selectedCancellation = manualSelection && item?.replyAfterCancellation &&
        item.jobId && input.jobId === item.jobId;
      if (entries.length !== 1 || !(item?.needsReply || selectedCancellation) || item.ambiguousThread ||
          (input.jobId && (manualSelection || item.jobId) && input.jobId !== item.jobId) ||
          incoming?.direction !== 'incoming' || action.operation !== 'reply:' + incoming.id) {
        throw new Error('回复须对应已同步且尚未回复的最新 HR 来信');
      }
    }
    action.text = requiredString(input.text, '待发送消息');
    if (input.jobId) action.jobId = requiredString(input.jobId, '相关平台岗位 ID');
    if (input.threadUrl != null) action.threadUrl = requiredWebUrl(input.threadUrl, '原会话链接');
  } else {
    const row = db.prepare('SELECT body FROM jobs WHERE platform = ? AND job_id = ?').get(action.platform, attachment ? action.jobId : action.target);
    if (!row) throw new Error('先保存平台上确认的岗位详情');
    action.job = JSON.parse(row.body);
    const { preferences, context, model, decision, current, hasDetail, ready } =
      checkTarget(db, action.job, input.override, action.account, Boolean(action.unsentEvidence));
    if (manualGrant) {
      if (!hasDetail) throw new Error('直接投递前须核实岗位正文');
      if (!ready) throw new Error('直接投递前须按当前简历和岗位重新评估，确认中高匹配');
    }
    if (dispatchId && current.matchStale && !model) throw new Error('简历或岗位已变化，请重新评估');
    if (action.unsentEvidence && model?.status !== 'matched') throw new Error('先核实已开聊岗位与简历匹配');
    if (decision.reviewAllowed) action.acceptedReviewCategories = decision.reviewCategories;
    action.resumeId = requiredString(input.resumeId, '实际使用的简历版本 ID');
    const resumeRow = currentResumeRow(db);
    if (!resumeRow) throw new Error('先归档实际使用的简历版本');
    if (resumeRow.id !== action.resumeId) throw new Error('当前简历已变化，请先核对实际投递版本');
    const resume = JSON.parse(resumeRow.body);
    if (attachment) {
      if (!ready || current.screen.companySizeFit !== 'match') throw new Error('请先确认岗位匹配和公司规模');
      action.fileName = requiredString(resume.originalName, '附件简历名称');
      if (input.fileName !== action.fileName) throw new Error('附件名称与当前简历不符');
    }
    if (kind === 'contact') {
      const boss = action.platform === 'boss' && input.control === '立即沟通' && (manualSelection || runGrant);
      const liepin = action.platform === 'liepin' && input.control === '聊一聊' && manualSelection;
      if ((!boss && !liepin) || input.historyEmpty !== true) {
        throw new Error('首次开聊须核实平台入口、空会话和本轮授权，猎聘仅支持手动指定');
      }
      if (!model || !['matched','review'].includes(model.status)) throw new Error('请先核实岗位与简历匹配');
      action.jobId = action.target;
      action.control = input.control;
      action.historyEmpty = true;
      if (input.usePlatformGreeting) {
        action.usePlatformGreeting = true;
      } else {
        action.text = requiredString(input.text,'首次招呼');
        if (input.greetingStyle != null) action.variant = greetingVariant(input.greetingStyle);
        if (/[{}]/.test(action.text)) throw new Error('请完成招呼文案');
      }
      action.initiatedByUser = true;
      action.operation = 'first-contact';
      action.target = 'job:' + action.jobId;
    } else {
      const hasFile = resume.file && !resume.fileOutdated && existsSync(resume.file)
        && (!resume.sha256 || createHash('sha256').update(readFileSync(resume.file)).digest('hex') === resume.sha256);
      let onlineVersion = input.onlineResumeVersion;
      if (onlineVersion == null && resume.online?.platform === action.platform && resume.online.account === action.account) {
        onlineVersion = resume.online.version;
      }
      if (onlineVersion != null) onlineVersion = requiredString(onlineVersion, '已核对的当前平台简历版本');
      const methods = [...(hasFile ? ['file'] : []), ...(onlineVersion ? ['online'] : [])];
      if (!methods.length && resume.fileOutdated) throw new Error('简历正文已修改，请先更新附件或核对在线简历版本');
      if (!methods.length) throw new Error('提供可用的本地简历文件或已核对的当前平台简历版本');
      action.resumeMethod = choice(input.resumeMethod ?? (methods.length === 1 ? methods[0] : null), methods, 'resumeMethod');
      if (action.resumeMethod === 'online') action.onlineResumeVersion = onlineVersion;
    }
    if (action.authorization === 'standing') {
      const grant = manualGrant ?? runGrant ?? setting(db, 'applyGrants', []).find(item => item.platform === action.platform && item.account === action.account);
      if (!grant) throw new Error('这个平台账号缺少持续投递授权');
      const matchedRole = requiredString(input.matchedRole, '符合的授权方向');
      const currentRole = requiredString(input.currentRole ?? matchedRole, '本轮匹配的求职方向');
      action.matchedRole = matchedRole;
      action.currentRole = currentRole;
      action.matchEvidence = requiredString(input.matchEvidence, '岗位要求对应的简历经历');
      if (!preferences.platforms.includes(action.platform)
        || !applicationDecision(screen(action.job, preferences, currentRole, context), model, preferences).allowed) {
        throw new Error('岗位须符合当前条件和已授权范围');
      }
      checkApplicationScope(db,grant,action.job,model,preferences,context,{
        role:matchedRole,account:action.account,day:time.localDay,dispatchId
      });
      action.scope = grant.scope;
    }
  }
  return { action, time };
}

export function reserveAction(db, input, runId) {
  runId = resolveRunId(runId);
  const keep = input?.kind === 'message' && /^(reply|follow-up|clarify):.+/.test(input.operation)
    && [input.text,input.account,input.threadId].every(value => typeof value === 'string' && value.trim())
    && activeAccounts(db).some(a => a.platform===input.platform && a.account===input.account);
  let result;
  try {
    result = reserveOnce(db,input,runId);
  } catch (error) {
    if (keep) saveDraft(db,{...input,reason:error.message});
    throw error;
  }
  if (keep && !result.proceed && !result.replayed) {
    saveDraft(db,{...input,reason:result.status==='pending' ? '已有待核实发送，先核对原会话' : '已有发送回执，请核对原会话'});
  }
  return result;
}

function reserveOnce(db,input,runId) {
  return transaction(db, () => {
    const request = operationRequest(db,'reserve',input);
    if (request?.reference) {
      const row = db.prepare("SELECT id,body,status,evidence FROM actions WHERE json_extract(body,'$.actionUid')=?")
        .get(request.reference);
      if (!row) throw new Error('原动作不存在，请核对备份与平台回执');
      return {...existingAction(row),replayed:true};
    }
    const prepared = prepareAction(db, input, runId);
    if (prepared.proceed === false) {
      if (prepared.actionUid) request?.save(prepared.actionUid);
      return prepared;
    }
    const { action, time } = prepared;
    checkPendingAttempts(db,action.platform);
    requireStep(db,runId ? readPlan(db).config : null,runId,action.platform,'reserve');
    recordActivity(db,runId,'reserved',action.platform,{action:actionType(action)});
    const id = insertAction(db, action, 'pending', null, time);
    request?.save(action.actionUid);
    return { id, actionUid:action.actionUid, status: 'pending', proceed: true };
  });
}

// The caller holds the write lock and has verified the pending row and run ID.
// Re-evaluate today's rules without re-consuming the review, quota or send slot.
export function validateDispatch(db, id, action, runId) {
  runId = resolveRunId(runId);
  if ((action.automationRunId ?? null) !== (runId ?? null)) throw new Error('动作不在本轮');
  const input = { ...action, jobId:action.kind === 'apply' ? action.target : action.jobId,
    threadId:action.target };
  const { action: fresh } = prepareAction(db, input, runId, id);
  if (!fresh) throw new Error('已有其他待核实操作');
  if (JSON.stringify(fresh.conversation) !== JSON.stringify(action.conversation)) {
    throw new Error('原会话已变化，请重新核实简历发送记录');
  }
  if (action.job && (fresh.job.company !== action.job.company || fresh.job.title !== action.job.title ||
      fresh.job.description !== action.job.description)) throw new Error('岗位已变化，请重新评估');
}

function historyMetadata(input, kind) {
  const metadata = {};
  if (input.eventDate != null) metadata.eventDate = calendarDate(input.eventDate, '发生日期');
  if (input.eventAt != null) {
    metadata.eventAt = timestamp(input.eventAt, '发生时间');
    const day = chinaDate.format(new Date(metadata.eventAt));
    if (metadata.eventDate && metadata.eventDate !== day) throw new Error('发生日期须与发生时间的北京时间一致');
    metadata.eventDate = day;
  }
  if (kind === 'apply' && input.threadId != null) {
    metadata.threadId = requiredString(input.threadId, '对应的平台会话 ID');
  }
  if (input.replyCheck != null) {
    const check = input.replyCheck;
    const status = choice(check.status, ['waiting', 'replied'], '会话核对结果');
    const checkedAt = timestamp(check.checkedAt, '核对时间');
    metadata.replyCheck = { status, checkedAt, evidence: requiredString(check.evidence, '会话核对凭据') };
    if (status === 'replied' && check.replyAt != null) {
      const replyAt = timestamp(check.replyAt, '回复时间');
      if (replyAt > checkedAt) throw new Error('回复时间不能晚于核对时间');
      metadata.replyCheck.replyAt = replyAt;
    }
  }
  if (input.dateLabel != null) metadata.dateLabel = requiredString(input.dateLabel, 'dateLabel');
  return { ...metadata, ...linkedMetadata(input) };
}

export function finishAction(db, input) {
  if (!Number.isSafeInteger(input.id) || input.id <= 0) throw new Error('使用 reserve 返回的动作 ID');
  const status = choice(input.status, ['pending', 'verified', 'failed'], 'status');
  const evidence = requiredString(input.evidence, '平台核对结果或未核实原因');
  return transaction(db, () => {
    const current = db.prepare('SELECT body, status, evidence FROM actions WHERE id = ?').get(input.id);
    if (!current) throw new Error('动作记录不存在');
    const action = JSON.parse(current.body);
    assertActionReference(action,input);
    const reference = {id:input.id, actionUid:action.actionUid};
    if (current.status !== 'pending' || (status === 'pending' && evidence === current.evidence)) {
      return { ...reference, status:current.status, evidence:current.evidence, replayed:true,
        ...(status !== current.status ? {conflict:true} : {}) };
    }
    // A click may have reached the platform even when the browser timed out.
    // Releasing this reservation makes a new send possible.
    if (status === 'failed' && (action.dispatchedAt || action.verifyOnly)) {
      if (input.platformRejected !== true) {
        throw new Error('已尝试点击，只有平台明确拒绝才可用 platformRejected:true 标记失败。结果不明保留 pending，只核对原动作。');
      }
      action.platformRejected = true;
    }
    if (action.kind === 'resume_sent' && status === 'verified' && !action.confirmedAt) {
      throw new Error('请先完成附件发送确认，已有发送记录请通过 history-save 核实');
    }
    const verified = status === 'verified' ? { ...action, ...historyMetadata(input, action.kind) } : null;
    const checkedAt = new Date().toISOString();
    if (verified?.kind === 'contact') {
      verified.target = requiredString(input.threadId,'已核实的平台会话 ID');
      verified.operation = '';
      if (!verified.eventAt) throw new Error('请提供首次打招呼的实际发信时间');
      db.prepare("UPDATE actions SET target=?, operation='' WHERE id=?").run(verified.target,input.id);
    }
    db.prepare('UPDATE actions SET body = ?, status = ?, evidence = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(verified ?? action), status, evidence, checkedAt, input.id);
    if (verified?.kind === 'apply') {
      const { platform, account, target, threadId } = verified;
      const replied = listProgress(db, platform, account, [target], { replyStatus: 'replied' }).length > 0;
      if (!replied) {
        upsertJobProgress(db, {
          platform, account, jobId: target, threadId: threadId ?? null,
          metadata: linkedMetadata(verified), stage: { value: 'waiting', checkedAt, evidence },
        }, true);
      }
    }
    if (action.automationRunId && readState(db).runs.slice(0,10).some(run=>run.id===action.automationRunId)) {
      recordActivity(db,action.automationRunId,'outcome',action.platform,{action:actionType(action),status});
    }
    return { ...reference, status, evidence };
  });
}

export function syncHistory(db, inputs, {insertOnly=false}={}) {
  if (!Array.isArray(inputs)) throw new Error('求职历史应为列表');
  return transaction(db, () => {
    let added = 0;
    let updated = 0;
    const receipts = [];
    for (const input of inputs) {
      const kind = choice(input.kind ?? 'apply', historyKinds, '历史动作类型');
      const action = {
        platform: platformId(input.platform),
        account: requiredString(input.account, '平台账号标识'),
        kind,
        target: kind === 'apply'
          ? requiredString(input.jobId, '平台岗位 ID')
          : requiredString(input.threadId, '平台会话 ID'),
        operation: '',
        authorization: 'history',
      };
      const metadata = historyMetadata(input, kind);
      if (kind === 'contact') {
        if (input.initiatedByUser !== true) throw new Error('主动开聊记录需要发起方为求职者的证据');
        metadata.initiatedByUser = true;
      }
      if (kind !== 'apply') {
        if (input.jobId != null) metadata.jobId = requiredString(input.jobId, '对应的平台岗位 ID');
      }
      const evidence = requiredString(input.evidence, '平台求职历史凭据');
      const current = previousAction(db, action);
      const reference = { platform: action.platform, account: action.account, kind, target: action.target };
      if (current && insertOnly) throw new Error('已有投递或待核实操作，请刷新查看。');
      if (!current) {
        const id = insertAction(db, { ...action, ...metadata }, 'verified', evidence);
        receipts.push({ id, ...reference });
        added += 1;
        continue;
      }

      const stored = JSON.parse(current.body);
      if (kind === 'resume_sent' && ((stored.eventDate && metadata.eventDate && metadata.eventDate < stored.eventDate)
        || (stored.eventAt && metadata.eventAt && metadata.eventAt < stored.eventAt))) continue;
      const merged = { ...stored, ...metadata };
      const hasNewDate = metadata.eventDate && metadata.eventDate !== stored.eventDate;
      const dateChanged = stored.eventDate && hasNewDate;
      const timeChanged = stored.eventAt && metadata.eventAt && metadata.eventAt !== stored.eventAt;
      const threadChanged = stored.threadId && metadata.threadId && metadata.threadId !== stored.threadId;
      const jobChanged = stored.jobId && metadata.jobId && metadata.jobId !== stored.jobId;
      const eventChanged = dateChanged || timeChanged || threadChanged || jobChanged;
      if (hasNewDate && !metadata.dateLabel) delete merged.dateLabel;
      if (dateChanged && !metadata.eventAt) delete merged.eventAt;
      if (eventChanged && !metadata.replyCheck) delete merged.replyCheck;
      if (!eventChanged && stored.replyCheck && metadata.replyCheck) {
        const previous = stored.replyCheck;
        const observed = metadata.replyCheck;
        const usePrevious = previous.status === observed.status
          ? previous.checkedAt > observed.checkedAt
          : previous.status === 'replied';
        if (usePrevious) merged.replyCheck = previous;
        if (previous.status === 'replied' && observed.status === 'replied') {
          const latestReplyAt = observed.replyAt && observed.replyAt > (previous.replyAt ?? '')
            ? observed.replyAt : previous.replyAt;
          if (latestReplyAt) merged.replyCheck = { ...merged.replyCheck, replyAt: latestReplyAt };
        }
      }
      // An observation with no date must not replace a dated event's original evidence.
      const preservesDate = stored.eventDate && !metadata.eventDate;
      if (preservesDate) {
        if (stored.dateLabel === undefined) delete merged.dateLabel;
        else merged.dateLabel = stored.dateLabel;
        if (webUrl(stored.sourceUrl)) merged.sourceUrl = stored.sourceUrl;
      }
      const body = JSON.stringify(merged);
      const proof = preservesDate ? current.evidence : evidence;
      if (current.status !== 'verified' || body !== current.body || proof !== current.evidence) {
        db.prepare("UPDATE actions SET body = ?, status = 'verified', evidence = ?, updated_at = ? WHERE id = ?")
          .run(body, proof, new Date().toISOString(), current.id);
        updated += 1;
      }
      receipts.push({ id: current.id, ...reference });
    }
    return { seen: inputs.length, added, updated, receipts };
  });
}
