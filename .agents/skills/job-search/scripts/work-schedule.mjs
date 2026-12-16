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
  double_weekend: /双休|五天工作制/,
  five_and_half: /(?:^|[为是：:\s])(?:5\.5|五天半)(?:\s*天)?(?:工作制|制|$)|(?:5\.5\s*天|五天半)工作|每周\s*(?:5\.5\s*天|五天半)|5\.5\s*天\/周|周六(?:只上|上班|上)?半天|周六上午(?:上班|工作)/,
  alternating: /大小周/,
  single_day: /单休|六天工作制/,
  rotating: /轮休|排班休息/,
};

function scheduleInDescription(description) {
  if (typeof description !== 'string') return null;
  const normalized = description.normalize('NFKC')
    .replace(/单双休(?:交替|轮换|轮流)|大周\s*双休|小周\s*单休/g, '大小周');
  const detected = new Set();
  let mentioned = false;
  for (const clause of normalized.split(/[。！？!?，,；;\r\n]/)) {
    const terms = schedules.filter(id => scheduleTerms[id].test(clause));
    if (!terms.length) continue;
    mentioned = true;
    if (/(不保证|不一定|不固定|无固定|可选|视情况|视项目|视部门|视门店|或单休|单双休|待定|偶尔|有时)/.test(clause)) return 'unknown';
    // Treat exclusions as incomplete evidence. They don't identify the actual workweek.
    if (/(?:不|无|非|没有|取消|拒绝)(?:再|是|搞|做|安排|提供|接受|执行|实行)?\s*(?:双休|单休|大小周|轮休|5\.5\s*天|五天半|五天工作制)|(?:期待|希望|倾向|要求上家)\S{0,8}(?:双休|单休|大小周|轮休)/.test(clause)) continue;
    for (const term of terms) detected.add(term);
  }
  if (detected.size === 1) return [...detected][0];
  return mentioned ? 'unknown' : null;
}

export function jobWorkSchedule(job) {
  if (job.workSchedule != null) return schedules.includes(job.workSchedule) ? job.workSchedule : 'unknown';
  return scheduleInDescription(job.description) ?? (job.doubleWeekend === 'yes' ? doubleWeekend : 'unknown');
}
