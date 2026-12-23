import { choice, platformId, transaction } from '../core.mjs';
import { exclusionCategory, reviewCategoryLabels } from '../review-reasons.mjs';
import { readPlan, readState, runTimeout } from './state.mjs';

const keepEvents=200;
const scopes={jobs:'岗位',messages:'消息',interviews:'面试'};
const actions={apply:'投递简历',contact:'首次开聊',greet:'首次开聊',reply:'回复来信',followup:'跟进未回复会话'};
const outcomes={complete:'已完成',partial:'仅核对了部分内容',failed:'核对失败',login:'等待重新登录',
  limited:'平台限制访问，已暂停',blocked:'需要人工验证，已暂停',budget:'已达到访问或发送上限',
  account:'账号或平台已变化',timeout:'运行超时',cli:'未找到 Codex CLI',auth:'需要登录 Codex',
  stopped:'已停止',closed:'已到访问结束时间',error:'执行异常',missing:'没有收到同步结果',
  interrupted:'运行中断',action:'发送失败或尚无明确回执',skipped:'确认的操作未执行'};
const stages={
  search:['正在搜索新岗位','按已保存的方向与地区查询，随后核对本地历史'],
  match:['正在比对简历与岗位要求','检查项目经验、任职条件和已设偏好'],
  chat:['正在核对最近会话','检查最新消息和投递进展，避免重复回复'],
  reply:['正在拟写回复','结合最新来信和已确认的简历信息'],
  followup:['正在筛选跟进对象','检查上次联系时间、跟进次数和对方是否已回复'],
  interview:['正在核对面试安排','检查时间、关联岗位和已有面试记录'],
};
const decisions={
  already:'已有申请或沟通记录', pending:'上次发送结果尚未确认', changed:'岗位或会话发生变化',
  mismatch:'岗位要求与简历经验不符', preference:'不符合已保存的求职条件',
  answered:'最新来信已处理', rejected:'对方已明确拒绝', interval:'尚未到跟进时间或次数已满',
  unclear:'依据不足，需要本人确认', conflict:'面试时间或关联岗位存在冲突', permission:'本轮未授权这一操作',
};
const n=value=>Number.isSafeInteger(value) && value>=0 ? value : 0;
const label=(dict,key)=>typeof key==='string' && Object.hasOwn(dict,key) ? dict[key] : '';
const joined=parts=>parts.filter(Boolean).join(' · ');
const counts=(parts)=>joined(parts.map(([name,count])=>n(count)?name+' '+count:''));
export const actionType=a=>a.kind!=='message'?a.kind:a.operation.startsWith('follow-up:')?'followup':'reply';

// No generic log(text). Convert trusted events to fixed labels and numeric
// counters before persistence. Never forward browser, model, or CLI output.
function describe(code,p) {
  const action=label(actions,p.action);
  switch (code) {
    case 'start': return ['system',p.reviewId?'开始执行已确认的操作':p.attempt?'开始补查':'开始本轮任务',
      joined([p.tasks.includes('progress')?'查进展':'',p.tasks.includes('jobs')?'找岗位':'',n(p.selected.length)+' 个可用平台'])];
    case 'probe': return ['system','正在检查平台列表','比较消息和上次成功同步的记录'];
    case 'unchanged': return ['system','列表未变化','沿用已核实的记录，跳过本轮深入检查'];
    case 'attention': return ['system','有本地待办','需要核对最新会话或尚无回执的操作'];
    case 'inspect': return ['system','需要进一步核对','列表有变化或当前信息不足'];
    case 'executor': return ['system','开始处理求职任务','按本轮平台和发送权限执行'];
    case 'page': return ['system','已允许访问页面','本轮该平台第 '+n(p.pages)+' 次页面操作'];
    case 'wait': return ['system','等待访问间隔','至少等待 '+n(p.seconds)+' 秒，再核对当前状态'];
    case 'stage': return ['ai',...stages[choice(p.step,Object.keys(stages),'处理步骤')]];
    case 'skip': return ['ai','已跳过',decisions[choice(p.reason,Object.keys(decisions),'跳过原因')]];
    case 'batch': {
      const rows=p.receipts.map(r=>r.check);
      const totals={};
      for (const row of rows) if (row.status==='excluded') {
        const category=exclusionCategory(row.reason);
        totals[category]=(totals[category]??0)+1;
      }
      const sum=status=>rows.filter(row=>row.status===status).length;
      return ['system','初筛 '+rows.length+' 个岗位',counts([['重复',sum('repeat')],['已处理',sum('already')],
        ['提交待核实',sum('pending')],['复用匹配',sum('cached')],['需读详情',sum('detail')],['已排除',sum('excluded')],
        ...Object.entries(totals)])];
    }
    case 'match': {
      const sum=level=>p.rows.filter(row=>row.level===level).length;
      const categories=reviewCategoryLabels.filter(category=>p.rows.some(row=>row.level==='review' &&
        (row.reviewCategories ?? ['岗位匹配']).includes(category)));
      return ['ai','已比对 '+p.rows.length+' 个岗位',joined([counts([['高度匹配',sum('high')],['部分匹配',sum('medium')],
        ['低匹配',sum('low')],['待核实',sum('review')]]),categories.join('、')])];
    }
    case 'messages': return ['system','会话已同步','新增 '+n(p.added)+' 条，其中来信 '+n(p.incomingAdded)+' 条'];
    case 'interviews': return ['system','已核对面试安排',counts([['新登记',p.added],['已更新',p.updated],['无变化',p.unchanged],['冲突',p.conflicts?.length]]) || '未发现新安排'];
    case 'interview': return ['system','面试安排已核实','已核对关联岗位和时间'];
    case 'review': return ['ai','建议已保存',action+'，等待你在「今天」确认'];
    case 'reserved': return ['action','准备'+action,'已登记操作，尚未确认发送'];
    case 'dispatch': return ['action','正在尝试'+action,'等待平台回执'];
    case 'duplicate': return ['system','跳过重复操作','本地已有操作或结果待核实'];
    case 'outcome': return p.status==='verified'?['action',action+'已核实','已记录平台回执']:
      ['warning',action+(p.status==='failed'?'失败':'待核实'),'保留记录，避免重复提交'];
    case 'sync': return [p.status==='complete'?'system':'warning',label(scopes,p.scope)+'同步',label(outcomes,p.status) || '待核实'];
    case 'retry': return ['warning','已安排补查','至少等待 '+n(p.minutes)+' 分钟，先核对原操作'];
    case 'finish': return [p.status==='complete'?'system':'warning','本轮'+(label({failed:'未完成',partial:'部分完成'},p.status)||label(outcomes,p.status)),
      '已核实发送 '+n(p.sent)+' 次，待核实 '+n(p.pending)+' 次'];
    default: throw new Error('未知运行事件');
  }
}

// Writes participate in the business transaction. A rolled back action must
// never leave a successful log entry. Bound both history length and row count.
export function recordActivity(db,runId,code,platform=null,p={},now=new Date()) {
  if (!runId) return;
  const [kind,title,detail]=describe(code,p);
  if (platform!==null) platformId(platform);
  db.prepare('INSERT INTO automation_events(run_id,at,platform,kind,title,detail) VALUES(?,?,?,?,?,?)')
    .run(runId,now.toISOString(),platform,kind,title,detail);
  db.prepare(`DELETE FROM automation_events WHERE run_id=? AND seq<=(
    SELECT seq FROM automation_events WHERE run_id=? ORDER BY seq DESC LIMIT 1 OFFSET ?)`)
    .run(runId,runId,keepEvents);
  if (code==='start') db.exec(`DELETE FROM automation_events WHERE run_id NOT IN
    (SELECT run_id FROM automation_events GROUP BY run_id ORDER BY max(seq) DESC LIMIT 10)`);
}

export function reportStep(db,runId,input) {
  return transaction(db,()=>{
    const run=readState(db).runs[0];
    const plan=readPlan(db);
    const platform=platformId(input.platform);
    if (!runId || run?.id!==runId || run.status!=='running' || !plan?.config.enabled || run.revision!==plan.revision ||
      !(run.delegated ?? run.selected).includes(platform) || run.halted?.[platform] ||
      Date.parse(run.startedAt)+runTimeout<=Date.now()) throw new Error('不在本轮任务范围内');
    if (Object.keys(input).some(k=>!['platform','step','reason'].includes(k))) throw new Error('只接受操作步骤和标准原因');
    const skip=input.step==='skip';
    if (!skip && (!label(stages,input.step) || input.reason!=null)) throw new Error('无效的操作步骤');
    if (!skip && !run.tasks.includes(['search','match'].includes(input.step)?'jobs':'progress')) throw new Error('未开启该任务');
    if (input.step==='interview' && !run.scopes.includes('interviews')) throw new Error('未开启面试同步');
    recordActivity(db,runId,skip?'skip':'stage',platform,input);
    return {saved:true};
  });
}

export function readActivity(db,{runId,after=0}={}) {
  const runs=readState(db).runs.slice(0,10);
  const run=runId?runs.find(row=>row.id===runId):runs[0];
  const result={runId:run?.id ?? null,status:run?.status ?? null,events:[],limit:keepEvents};
  if (!run || !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='automation_events' AND type='table'").get()) return result;
  const cursor=n(after);
  result.events=db.prepare(`SELECT seq,at,platform,kind,title,detail FROM automation_events
    WHERE run_id=? AND seq>? ORDER BY seq LIMIT ?`).all(run.id,cursor,keepEvents);
  return result;
}
