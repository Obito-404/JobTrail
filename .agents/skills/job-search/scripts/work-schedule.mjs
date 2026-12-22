import { choice, stringList } from './core.mjs';

export const workScheduleLabels = {
  double_weekend: '双休',
  five_and_half: '5.5 天（周六上午）',
  alternating: '大小周',
  single_day: '单休',
  rotating: '轮休或排班',
};
const schedules = Object.keys(workScheduleLabels);
const doubleWeekend = 'double_weekend';

export function normalizeWorkSchedule(value, legacy = 'any') {
  if (value === null || value === undefined) {
    return {
      accepted: legacy === 'require' ? [doubleWeekend] : [],
      preferred: legacy === 'prefer' ? doubleWeekend : null,
    };
  }
  if (typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !['accepted','preferred'].includes(key))) {
    throw new Error('作息偏好应包含可接受的作息和首选作息');
  }
  const accepted = stringList(value.accepted ?? [], '可接受的作息')
    .map(id => choice(id, schedules, '可接受的作息'));
  const preferred = value.preferred == null ? null : choice(value.preferred, schedules, '首选作息');
  if (preferred && accepted.length && !accepted.includes(preferred)) {
    throw new Error('请从可接受的作息中选择首选');
  }
  return { accepted: schedules.filter(id => accepted.includes(id)), preferred };
}

export function legacyWeekendMode({ accepted, preferred }) {
  if (accepted.length === 1 && accepted[0] === doubleWeekend) return 'require';
  if (!accepted.length && preferred === doubleWeekend) return 'prefer';
  return 'any';
}

const scheduleTerms = {
  double_weekend: [
    /双休|周末休息/,
    /(?:五|(?<![\d.])5)\s*天\s*(?:工作制|工时制|(?:八|8)\s*小时|8\s*h\b)/i,
    /每周\s*(?:工作|上班)\s*(?:五|5)\s*天(?!半)/,
    /(?:周|星期)六(?:、|和|及|与|\s)*(?:周|星期)日休息/,
    /(?:周|星期)一\s*(?:至|到|[-—~])\s*(?:周|星期)五\s*(?:上班|工作(?!日))/,
    /工作时间\s*[:：]?\s*(?:周|星期)一\s*(?:至|到|[-—~])\s*(?:周|星期)五/,
  ],
  five_and_half: [
    /(?:^|[为是：:\s])(?:5\.5|五天半)(?:\s*天)?(?:工作制|制|$)|(?:5\.5\s*天|五天半)工作/,
    /每周\s*(?:工作|上班)?\s*(?:5\.5\s*天|五天半)|5\.5\s*天\/周/,
    /周六(?:只上|上班|上)?半天|周六上午(?:上班|工作)|周六(?:只)?(?:工作|上班)\s*(?:四|4)\s*小时/,
  ],
  alternating: [/大小周|隔周双休|单双休(?:交替|轮换|轮流)/],
  single_day: [
    /单休|(?:六|(?<![\d.])6)\s*天\s*(?:(?:八|8)\s*小时\s*)?工作制/,
    /每周\s*(?:工作|上班)\s*(?:六|6)\s*天/,
    /(?:周|星期)一\s*(?:至|到|[-—~])\s*(?:周|星期)六\s*(?:上班|工作(?!日))|(?:上|做)六休一/,
  ],
  rotating: [/轮休|排班休息|(?:休息|休假)(?:时间)?(?:按|根据|由)排班|(?:上|做)\s*[二三四234]\s*休\s*[一二三123]/],
};

export function inferWorkSchedule(description) {
  if (typeof description !== 'string') return null;
  const normalized = description.normalize('NFKC')
    .replace(/<\/?(?:br|p|div|li)\b[^>]*>/gi, '\n')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/大周\s*双休[、,，;；\s]*小周\s*单休|小周\s*单休[、,，;；\s]*大周\s*双休/g, '大小周')
    .replace(/\(大周\s*双休\s*[/、,，]\s*小周\s*单休\)/g, '大小周');
  const detected = new Map();
  const ambiguous = [];
  let previousScheduleClause = false;
  for (const clause of normalized.split(/[。！？!?，,；;\r\n]/)) {
    let terms = schedules.filter(id => scheduleTerms[id].some(pattern => pattern.test(clause)));
    if (!terms.length) {
      if (previousScheduleClause && /^(?:具体|实际)?\s*(?:视(?:情况|项目|部门|门店)|根据.{0,8}(?:安排|需要)|以.{0,12}为准)/.test(clause.trim())) ambiguous.push(clause.trim());
      previousScheduleClause = false;
      continue;
    }
    // A project about shift scheduling is not a statement of the employee's hours.
    if (/(?:开发|研发|设计|制定|规划|维护|管理|优化).{0,18}(?:排班|轮休|工时|工作制)(?:方案|系统|功能|规则|模型)/.test(clause)) {
      previousScheduleClause = false;
      continue;
    }
    previousScheduleClause = true;
    if (terms.includes('alternating') && /单双休(?:交替|轮换|轮流)|隔周双休/.test(clause)) terms = ['alternating'];
    const uncertain = /不保证|不能保证|无法保证|不一定|不固定|无固定|没有固定|可选|视情况|视项目|视部门|视门店|待定|偶尔|有时|根据.{0,8}(?:安排|需要)|(?:双休|单休|大小周|轮休)\s*(?:或|\/)|(?:期待|希望|倾向|要求上家)\S{0,8}(?:双休|单休|大小周|轮休)/.test(clause);
    const negated = /(?:不|无|非|没有|取消|拒绝)(?:再|是|搞|做|安排|提供|接受|执行|实行)?\s*(?:双休|单休|大小周|轮休|5\.5\s*天|五天半|[五5]\s*天工作制)/.test(clause);
    if (uncertain || negated) {
      ambiguous.push(clause.trim());
      continue;
    }
    for (const term of terms) detected.set(term, clause.trim());
  }
  if (detected.size === 1 && !ambiguous.length) {
    const [[schedule, evidence]] = detected;
    return { schedule, evidence };
  }
  if (detected.size || ambiguous.length) return { schedule: 'unknown', evidence: [...new Set([...detected.values(), ...ambiguous])].join('；') };
  return null;
}

export function jobScheduleInfo(job) {
  const observed = inferWorkSchedule([job.workScheduleEvidence, job.description].filter(Boolean).join('\n'));
  if (schedules.includes(job.workSchedule)) return { schedule: job.workSchedule, evidence: job.workScheduleEvidence ?? (observed?.schedule === job.workSchedule ? observed.evidence : null) };
  if (observed && !(job.doubleWeekend === 'no' && observed.schedule === doubleWeekend)) return observed;
  if (!observed && job.doubleWeekend === 'yes') return { schedule: doubleWeekend, evidence: job.workScheduleEvidence ?? null };
  return { schedule: 'unknown', evidence: observed?.evidence ?? job.workScheduleEvidence ?? null };
}

export const jobWorkSchedule = job => jobScheduleInfo(job).schedule;
