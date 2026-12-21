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
