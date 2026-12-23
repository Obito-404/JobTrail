import { choice, platformId, requiredString, defaultPrefs, setting } from './core.mjs';

// Examples are for the settings UI only. Drafts must use the current job and supplied facts.
export const greetingStyles = [
  { id:'project', label:'项目成果', hint:'先说项目带来的改变，优先用一个能核实的结果。',
    pattern:'我做过{项目}，{成果}。简历里有这个项目的具体做法。' },
  { id:'problem', label:'解决难题', hint:'从岗位最想解决的问题切入，紧接着说你做过什么。',
    pattern:'看到你们在做{需求}。我做过{项目}，{成果}。' },
  { id:'industry', label:'同行经验', hint:'有相同业务场景时，让对方一眼看出你懂这行。',
    pattern:'我在{场景}做过{项目}，{成果}。想和您聊聊{岗位}。' },
  { id:'portfolio', label:'作品引导', hint:'指向简历里真实存在的案例，告诉对方打开后看哪里。',
    pattern:'{成果}。简历里的「{项目}」展示了我如何实现{需求}。' },
  { id:'custom', label:'自定义', hint:'直接写一段话，也可以插入每个岗位单独填写的内容。' },
];
export const greetingFields = ['公司','岗位','需求','场景','项目','成果'];

export function normalizeGreeting(value) {
  const style = choice(value?.style, greetingStyles.map(s => s.id), '招呼类型');
  const template = value.template ?? '';
  if (typeof template !== 'string' || template.length > 500) throw new Error('自定义招呼请控制在 500 字以内');
  if (style === 'custom' && !template.trim()) throw new Error('请填写自定义招呼');
  let rest = template;
  for (const field of greetingFields) rest = rest.replaceAll('{' + field + '}', '');
  if (/[{}]/.test(rest)) throw new Error('请使用页面提供的招呼占位符');
  return { style, template: template.trim() };
}

export function greetingDraft(db, input) {
  const platform = platformId(input.platform);
  const jobId = requiredString(input.jobId, '岗位 ID');
  const row = db?.prepare('SELECT body FROM jobs WHERE platform=? AND job_id=?').get(platform, jobId);
  if (!row) throw new Error('先保存岗位');
  const job = JSON.parse(row.body);
  const saved = setting(db, 'preferences', {}).greeting ?? defaultPrefs.greeting;
  const pref = normalizeGreeting({ ...saved, ...(input.greeting ?? {}) });
  const style = greetingStyles.find(item => item.id === pref.style);
  const pattern = style.pattern ?? pref.template;
  const values = { ...input.values, 公司: job.company, 岗位: job.title };
  const missing = new Set();
  const text = pattern.replace(/\{([^{}]+)\}/gu, (_, field) => {
    const value = values[field];
    if (typeof value !== 'string' || !value.trim() || /[{}]/.test(value)) missing.add(field);
    return value?.trim?.() ?? '';
  });
  return { platform, jobId, greetingStyle: style.id,
    variant: style.label, hint: style.hint, missing: [...missing], text: missing.size ? null : text };
}

export function greetingVariant(style) {
  const selected = greetingStyles.find(s => s.id === style);
  if (!selected) throw new Error('请选择有效的招呼类型');
  return selected.label;
}
