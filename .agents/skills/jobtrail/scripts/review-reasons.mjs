const reasonRules = [
  ['作息', /作息|双休|单休|大小周|轮休|排班|休息[日天]|上班时间|工作时间|工时|工作制|加班|五天半|5\.5天|周六|周日/],
  ['薪资', /薪资|薪酬|工资|薪水|月薪|年薪|底薪|待遇|面议/],
  ['学历', /学历|学位|专科|大专|本科|硕士|博士|统招|高中|中专/],
  ['地点与距离', /地点|地址|工作地|城市|工作区域|到岗|通勤|距离|驻场|出差|远程|异地|多地/],
  ['公司条件', /公司人数|企业人数|人数规模|公司规模|企业规模|公司性质|企业性质|行业|融资|外包|劳务派遣|招聘主体|公司信息|企业资料|公司资质|工商/],
  ['岗位匹配', /岗位(?:匹配|方向|职责)|职责|简历.{0,6}匹配|匹配(?:度|分析|仍需|待)|项目(?:经验|经历)|技能|技术(?:要求|栈|方向)|工作经验|经验要求|年限|专业背景/],
  ['投递状态', /此前(?:提交|投递|发信)|(?:提交|投递|发信|发送|沟通|开聊)(?:结果|状态|情况|凭据|待核实|待确认)|平台回执|既往发简历|已投递.*核实|发简历.*待核实|历史动作|已有会话|操作结果|回执待/],
];

export const reviewCategoryLabels = [...reasonRules.map(([label]) => label), '其他'];
export const allowedReviewCategoryLabels = reviewCategoryLabels.filter(label => label !== '投递状态');

export function allowsReview(categories, allowed = [], screen) {
  // Merging a model assessment or a report must never relax the hard screen.
  return screen?.applicationAllowed !== false && categories.length > 0
    && categories.every(label => allowedReviewCategoryLabels.includes(label) && allowed.includes(label));
}

export function combineAssessment(screen, assessment) {
  if (!screen) return { status: 'unassessed' };
  if (screen.status === 'excluded') return { status: 'excluded', reason: screen.reasons[0] };
  if (assessment?.status === 'excluded') return assessment;
  if (screen.status === 'review') return { status: 'review', reason: screen.reasons[0] };
  return assessment ?? { status: 'unassessed' };
}

export function applicationDecision(screen, model, prefs) {
  const assessment = combineAssessment(screen, model ?? { status: 'eligible' });
  const categories = reviewCategories({ assessment, screenReasons: screen.reasons, matchAssessment: model });
  const reviewAllowed = assessment.status === 'review' && allowsReview(categories, prefs.allowReviewCategories, screen);
  return { status: assessment.status, reason: assessment.reason, reviewCategories: categories, reviewAllowed,
    allowed: ['eligible','matched'].includes(assessment.status) || reviewAllowed };
}

export function unresolvedExclusion(reason) {
  if (typeof reason !== 'string') return null;
  if (/^已有沟通或投递公司[：:]/.test(reason)) {
    return { reason: '同一公司有历史记录，当前岗位需独立核对', category: '岗位匹配', companyHistory: true };
  }
  if (/招聘主体未披露|(?:用工|招聘)主体.*未披露|未披露.*(?:用工|招聘)主体|无法确认(?:新)?公司身份/.test(reason)) {
    return { reason: '招聘主体待核实', category: '公司条件', companyHistory: false };
  }
  return null;
}

export function salaryFloorOnly(reason) {
  return /^(?:岗位)?(?:(?:薪资|薪酬|月薪)(?:下限|起点|起薪)|起薪)(?:不足|低于|未达到|未达)[\s\dA-Za-z.万千元人民币最低要求标准]*[。]?$/u.test(reason ?? '');
}

export function obsoleteSalaryReason(reason) {
  return salaryFloorOnly(reason) || /^(?:薪资区间待核实|薪资区间可达到目标，实际薪资待核实)[。]?$/.test(reason ?? '');
}

export function historicalRecheck(row) {
  if (row?.assessment?.status !== 'excluded') return null;
  const reason = row.matchAssessment?.status === 'excluded' ? row.matchAssessment.reason : row.assessment.reason;
  return unresolvedExclusion(reason);
}

// Keep independent model judgments, including older reports which did not
// distinguish the model assessment from the initial hard-filter reasons.
export function observationAssessment(row) {
  if (!row) return null;
  const recheck = historicalRecheck(row);
  if (recheck) return { status:'review', reason:recheck.reason, reviewCategories:[recheck.category] };
  if (row.assessment.status === 'review' && reviewCategories(row).includes('投递状态')) {
    return { status:'review', reason:row.assessment.reason, reviewCategories:['投递状态'] };
  }
  if (row.matchAssessment) return row.matchAssessment;
  if (['excluded','review'].includes(row.assessment.status) && row.assessment.reason && !row.screenReasons?.includes(row.assessment.reason)) {
    return row.assessment;
  }
  return null;
}

export function exclusionCategory(reason, role) {
  if (role === '经验或招聘阶段门槛') return '经验要求';
  if (role === '学历或院校门槛') return '学历';
  if (role === '工作地点不符合') return '地点与距离';
  if (role === '岗位已下架') return '岗位已下架';
  const text = reason ?? '';
  if (/岗位已下架|职位已(?:下架|关闭|结束|过期)/.test(text)) return '岗位已下架';
  if (/^薪资|^招聘薪资|^岗位月薪|^月薪|薪酬范围|薪酬下限|薪资下限不足/.test(text)) return '薪资';
  if (/^工作地点|^工作距离|^工作地址|^地点不符|^距离|^通勤|超出已选(?:城市|地点)/.test(text)) return '地点与距离';
  if (/^岗位学历|^学历|^院校|^学历门槛|^学校门槛/.test(text)) return '学历';
  if (/^作息|^双休|^单休|^大小周|^工作时间/.test(text)) return '作息';
  if (/^公司|^企业|^按已登记的面试进展|^招聘主体|^已有沟通或投递公司/.test(text)) return '公司条件';
  if (/^实习|^校招|^经历|^经验|^工作年限|^招聘阶段|^明确要求\d+\s*年/.test(text)) return '经验要求';
  return text || role ? '岗位方向' : '其他';
}

export function reviewCategories(row) {
  const { assessment, screenReasons = [], matchAssessment } = row;
  if (assessment?.status !== 'review') return [];
  const model = matchAssessment?.status === 'review' ? matchAssessment : null;
  const categories = new Set();
  const reasons = new Set(screenReasons);
  for (const finding of [assessment, model].filter(Boolean)) {
    const labels = (finding.reviewCategories ?? []).filter(label => reviewCategoryLabels.includes(label));
    if (labels.length) labels.forEach(label => categories.add(label));
    else reasons.add(finding.reason);
  }
  for (const reason of reasons) {
    if (typeof reason !== 'string' || !reason.trim()) continue;
    const labels = reasonRules.filter(([, pattern]) => pattern.test(reason)).map(([label]) => label);
    for (const label of labels.length ? labels : ['其他']) categories.add(label);
  }
  if (!categories.size) categories.add('其他');
  return reviewCategoryLabels.filter(label => categories.has(label));
}

export function summarizeReviewCategories(rows) {
  const counts = new Map();
  for (const row of rows) {
    for (const label of reviewCategories(row)) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return reviewCategoryLabels.filter(label => counts.has(label)).map(label => ({ label, count: counts.get(label) }))
    .sort((a, b) => b.count - a.count);
}
