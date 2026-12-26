function monthlySalaryMatch(label) {
  const text = typeof label === 'string'
    ? label.normalize('NFKC').toLowerCase().replace(/\s+/g, '').replace(/([k万千])元/g, '$1') : '';
  if (/年薪|年包|\/[年天日时次]|以下|以内|面议|每天|每年|日薪|时薪|港币|港元|hkd|hk\$|美元|usd|年$/.test(text)) return null;
  return /^(\d+(?:\.\d+)?)([k万千元]?)(?:[-~至–—](\d+(?:\.\d+)?)([k万千元]?))?(?:·\d+薪|\/月|以上|起|$)/.exec(text);
}

function amount(number, unit) {
  const value = +number * (unit === '万' ? 10000 : /[k千]/.test(unit) ? 1000 : 1);
  return value > 0 && Number.isSafeInteger(Math.round(value)) ? Math.round(value) : null;
}

export function monthlyFloor(label) {
  const match = monthlySalaryMatch(label);
  if (!match) return null;
  const unit = match[2] || match[4];
  if (!unit && (!match[3] || +match[1] < 1000)) return null;
  return amount(match[1], unit);
}

// Older imports sometimes store the first amount one yuan above the printed floor.
export function startingSalary(job) {
  return monthlyFloor(job?.salaryLabel) ?? job?.monthlyMinCny ?? null;
}

// The upper amount comes from an explicitly stated monthly range.
export function monthlyCeiling(label) {
  const match = monthlySalaryMatch(label);
  if (!match?.[3]) return null;
  const floor = monthlyFloor(label);
  const ceiling = amount(match[3], match[4] || match[2]);
  return floor !== null && ceiling !== null && ceiling >= floor ? ceiling : null;
}

export function openMonthlyRange(label) {
  const match = monthlySalaryMatch(label);
  return Boolean(match && !match[3] && /(?:以上|起)$/.test(match[0]));
}
