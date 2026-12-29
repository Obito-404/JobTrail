import { choice, companySizeBands, educationChoices, educationOrder, employeeRange, nonnegativeInteger, platformId, requiredString, requiredWebUrl, stringList, transaction } from './core.mjs';
import { createHash } from 'node:crypto';
import { currentResumeRow, effectivePrefs, employerKey } from './profile.mjs';
import { defaultPrefs, timestamp } from './core.mjs';
import { cityFit, locationContext, locationFit, workplaceAddressKey } from './locations.mjs';
import { jobScheduleInfo, normalizeWorkSchedule, workScheduleLabels } from './work-schedule.mjs';
import { interviewCompanyRules } from './interviews.mjs';
import { allowsReview, applicationDecision, observationAssessment, obsoleteSalaryReason, reviewCategories, reviewCategoryLabels, unresolvedExclusion } from './review-reasons.mjs';
import { monthlyFloor, startingSalary } from './salary.mjs';
import { recordActivity } from './scheduler/activity.mjs';
export { workplaceAddressKey } from './locations.mjs';

const companyProfileFields = [
  'id', 'url', 'legalName', 'officeAddress', 'registeredAddress', 'website',
  'foundedOn', 'registeredOn', 'registeredCapital', 'fundingStage', 'businessScope', 'description',
];

function normalizeCompanyProfile(profile) {
  if (profile === null || profile === undefined) return profile;
  if (typeof profile !== 'object' || Array.isArray(profile)) throw new Error('公司资料应为对象');

  const fields = {};
  for (const field of companyProfileFields) {
    if (Object.hasOwn(profile, field)) {
      const value = profile[field];
      if (value === null) fields[field] = null;
      else if (field === 'url' || field === 'website') fields[field] = requiredWebUrl(value, field);
      else fields[field] = requiredString(value, field);
    }
  }
  if (Object.hasOwn(profile, 'sourceUrls')) {
    fields.sourceUrls = stringList(profile.sourceUrls, '公司资料来源网址')
      .map(value => requiredWebUrl(value, '公司资料来源网址'));
  }
  return fields;
}

function jobEducation(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('岗位学历应填写要求对象或 null');
  return {
    minimum: value.minimum == null ? null : choice(value.minimum, educationChoices, '岗位最低学历'),
    label: value.label == null ? null : requiredString(value.label, '岗位学历原文'),
  };
}

function mergeWorkplaceCoordinates(job, previous, observed) {
  const addresses = (Array.isArray(job.address) ? job.address : [job.address]).filter(workplaceAddressKey);
  const labels = new Map(addresses.map(address => [workplaceAddressKey(address), address]));
  const points = new Map();
  if (previous.location === job.location) {
    for (const point of previous.workplaceCoordinates ?? []) {
      const key = workplaceAddressKey(point.address);
      if (labels.has(key) || (key === null && !labels.size)) points.set(key, point);
    }
  }

  if (observed != null && !Array.isArray(observed)) throw new Error('岗位坐标应为列表');
  for (const point of observed ?? []) {
    const { lat, lng, crs } = point ?? {};
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) {
      throw new Error('填写平台提供的有效工作地点经纬度');
    }
    choice(crs, ['wgs84', 'gcj02', 'bd09'], '岗位坐标系');
    const address = point.address == null ? addresses[0] ?? null : requiredString(point.address, '坐标对应的工作地址');
    const key = workplaceAddressKey(address);
    if ((point.address == null && labels.size > 1) || (key !== null && !labels.has(key))) {
      throw new Error('岗位坐标必须对应已核实的工作地址');
    }
    const sourceUrl = requiredWebUrl(point.sourceUrl ?? job.url, '岗位坐标来源链接');
    points.set(key, { address: labels.get(key) ?? null, lat, lng, crs, sourceUrl });
  }
  return [...points.values()];
}

export function saveJobs(db, inputs) {
  return transaction(db, () => writeJobs(db, inputs));
}

export function writeJobs(db, inputs) {
  if (!Array.isArray(inputs)) throw new Error('岗位输入应为列表');
  const lookup = db.prepare('SELECT body FROM jobs WHERE platform = ? AND job_id = ?');
  const write = db.prepare(`
    INSERT INTO jobs VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(platform, job_id) DO UPDATE SET body = excluded.body, last_seen = excluded.last_seen
  `);

  let added = 0;
  const changed = [];
  const receipts = [];
  const now = new Date().toISOString();
  for (const input of inputs) {
    const platform = platformId(input.platform);
    const id = requiredString(input.id, '平台岗位 ID');
    const existing = lookup.get(platform, id);
    const stored = existing ? JSON.parse(existing.body) : {};
    const profile = normalizeCompanyProfile(input.companyProfile);
    const storedId = stored.companyProfile?.id;
    const nextCompany = input.company === undefined ? stored.company : requiredString(input.company, '公司名称');
    const sameEmployer = storedId && profile?.id ? storedId === profile.id : stored.company === nextCompany;
    const previous = sameEmployer ? stored : {};
    const job = { ...previous, ...input, platform, id };
    // A refresh or repair must not masquerade as a new match assessment.
    for (const key of ['firstSeen', 'lastSeen', 'screen', 'match', 'matchStale', 'favoriteAt']) delete job[key];
    if (previous.match) job.match = previous.match;
    if (previous.favoriteAt) job.favoriteAt = previous.favoriteAt;
    if (input.availability !== undefined) {
      const info = input.availability;
      const observed = {
        status: choice(info?.status, ['open', 'closed', 'unknown'], '岗位有效性'),
        checkedAt: timestamp(info.checkedAt, '岗位核实时间'),
        evidence: requiredString(info.evidence, '岗位有效性凭据'),
      };
      job.availability = previous.availability?.checkedAt > observed.checkedAt ? previous.availability : observed;
    }
    if (input.description !== undefined || input.detailCheckedAt) {
      job.detailCheckedAt = input.detailCheckedAt ? timestamp(input.detailCheckedAt, '详情核对时间') : now;
    }
    if (input.workplaceCoordinates?.length) job.coordinatesCheckedAt = now;
    if (profile && Object.keys(profile).length) job.companyCheckedAt = now;
    job.title = requiredString(job.title, '岗位名称');
    job.company = requiredString(job.company, '公司名称');
    if (input.url != null) job.url = requiredWebUrl(input.url, '岗位原文链接');
    job.monthlyMinCny = nonnegativeInteger(job.monthlyMinCny ?? null, 'monthlyMinCny');
    if (input.salaryLabel !== undefined) {
      if (input.salaryLabel !== previous.salaryLabel && input.monthlyMinCny === undefined) job.monthlyMinCny = null;
      job.monthlyMinCny = startingSalary(job);
    } else if (input.monthlyMinCny > 0 && monthlyFloor(previous.salaryLabel) !== job.monthlyMinCny) {
      // A newer numeric-only correction supersedes the previous label.
      delete job.salaryLabel;
    }
    job.doubleWeekend = choice(job.doubleWeekend ?? 'unknown', ['yes', 'no', 'unknown'], '岗位双休状态');
    if (Object.hasOwn(input, 'workScheduleEvidence')) {
      job.workScheduleEvidence = input.workScheduleEvidence == null ? null : requiredString(input.workScheduleEvidence, '岗位作息原文');
    }
    if (Object.hasOwn(input, 'workSchedule')) {
      job.workSchedule = choice(input.workSchedule ?? 'unknown', [...Object.keys(workScheduleLabels), 'unknown'], '岗位作息');
      if (job.workSchedule === 'unknown' && !input.workScheduleEvidence && input.description === undefined && workScheduleLabels[previous.workSchedule]) {
        // A list without a schedule must not erase an earlier confirmed detail.
        job.workSchedule = previous.workSchedule;
        job.workScheduleEvidence = previous.workScheduleEvidence;
      } else if (job.workSchedule !== previous.workSchedule && !Object.hasOwn(input, 'workScheduleEvidence')) {
        delete job.workScheduleEvidence;
      }
      job.doubleWeekend = job.workSchedule === 'unknown' ? 'unknown' : job.workSchedule === 'double_weekend' ? 'yes' : 'no';
    } else if (input.doubleWeekend === 'yes') {
      job.workSchedule = 'double_weekend';
      if (previous.workSchedule !== job.workSchedule && !Object.hasOwn(input, 'workScheduleEvidence')) delete job.workScheduleEvidence;
    } else if (input.doubleWeekend === 'no' && job.workSchedule === 'double_weekend') {
      delete job.workSchedule;
      if (!Object.hasOwn(input, 'workScheduleEvidence')) delete job.workScheduleEvidence;
    }
    if (Object.hasOwn(input, 'education')) job.education = jobEducation(input.education);
    if (Object.hasOwn(input, 'companySize')) job.companySize = employeeRange(input.companySize);
    if (Object.hasOwn(input, 'address')) {
      const addresses = typeof input.address === 'string' ? [input.address] : input.address ?? [];
      job.address = stringList(addresses, '岗位工作地址');
    }
    if (Object.hasOwn(job, 'workplaceCoordinates')) {
      const points = mergeWorkplaceCoordinates(job, previous, input.workplaceCoordinates);
      if (points.length) job.workplaceCoordinates = points;
      else {
        delete job.workplaceCoordinates;
        delete job.coordinatesCheckedAt;
      }
    }
    if (profile) {
      job.companyProfile = { ...previous.companyProfile, ...profile };
      if (profile.sourceUrls) {
        const savedSources = previous.companyProfile?.sourceUrls ?? [];
        job.companyProfile.sourceUrls = [...new Set([...savedSources, ...profile.sourceUrls])];
      }
    }
    const body = JSON.stringify(job);
    write.run(platform, id, body, now, now);
    receipts.push({ platform, id, wasNew: !existing });
    if (!existing) {
      added += 1;
      changed.push({ platform, id, change: 'new' });
    } else if (body !== existing.body) {
      changed.push({ platform, id, change: 'updated' });
    }
  }
  return { seen: inputs.length, added, changed, receipts };
}

// A personal bookmark is independent of collection dates and application history.
export function saveFavorite(db, input) {
  const platform = platformId(input.platform);
  const id = requiredString(input.id, '岗位 ID');
  const favorite = choice(input.favorite, [true, false], '是否收藏');
  return transaction(db, () => {
    const row = db.prepare('SELECT body FROM jobs WHERE platform=? AND job_id=?').get(platform, id);
    if (!row) throw new Error('找不到这个本地岗位');
    const job = JSON.parse(row.body);
    if (input.company !== undefined && input.company !== job.company) throw new Error('公司已变化，请刷新岗位');
    if (favorite) job.favoriteAt ??= new Date().toISOString();
    else delete job.favoriteAt;
    db.prepare('UPDATE jobs SET body=? WHERE platform=? AND job_id=?').run(JSON.stringify(job), platform, id);
    return { platform, id, favoriteAt: job.favoriteAt ?? null };
  });
}

function companySizeFit(observed, preference) {
  if (!preference || preference.mode === 'any') return null;
  const selected = preference.bands ? companySizeBands.filter(band => preference.bands.includes(band.id)) : [preference];
  const ranges = [];
  for (const band of selected) {
    const lower = band.minEmployees ?? 0;
    const upper = band.maxEmployees ?? Infinity;
    const last = ranges.at(-1);
    if (last && lower <= last.upper + 1) last.upper = Math.max(last.upper, upper);
    else ranges.push({ lower, upper });
  }
  if (ranges.length === 1 && ranges[0].lower === 0 && ranges[0].upper === Infinity) return 'match';
  const min = observed?.minEmployees ?? null;
  const max = observed?.maxEmployees ?? null;
  if (min === null && max === null) return 'unknown';

  const lower = min ?? 0;
  const upper = max ?? Infinity;
  if (ranges.some(range => lower >= range.lower && upper <= range.upper)) return 'match';
  return ranges.some(range => lower <= range.upper && upper >= range.lower) ? 'partial' : 'outside';
}

export function educationFit(requirement, maximum) {
  if (maximum == null || maximum === 'any') return null;
  if (requirement?.minimum === 'any') return 'match';
  const minimum = educationOrder.indexOf(requirement?.minimum);
  if (minimum < 0) return 'unknown';
  return minimum <= educationOrder.indexOf(maximum) ? 'match' : 'outside';
}

export function companyRule(job, prefs) {
  const names = [job.company, job.companyProfile?.legalName].filter(Boolean).map(employerKey);
  const interview = prefs[interviewCompanyRules]?.find(rule => names.includes(employerKey(rule.name)));
  if (interview) return interview;
  const matches = prefs.companies.filter(rule => names.includes(employerKey(rule.name)));
  return ['blocked', 'avoid', 'prefer'].map(mode => matches.find(rule => rule.mode === mode)).find(Boolean);
}

export function companyMode(job, prefs) {
  return companyRule(job, prefs)?.mode ?? null;
}

export function screen(job, prefs, matchedRole, context) {
  prefs = { ...defaultPrefs, ...prefs };
  const { excluded, review, ...geo } = locationFit(job, prefs, context);
  const locationUnresolved = excluded.length > 0 || review.length > 0;
  const rule = companyRule(job, prefs);
  const company = rule?.mode ?? null;
  if (company === 'blocked') excluded.push(rule.source === 'interview' ? '按已登记的面试进展跳过该公司' : '公司已列入黑名单');
  if (job.availability?.status === 'closed') excluded.push('岗位已下架');
  const city = cityFit(job.location, prefs.locations);
  if (city === 'unknown') review.push('工作地点待核实');
  else if (city === 'outside') excluded.push('工作地点不符');
  const floor = startingSalary(job);
  // Both preference bounds apply to the advertised starting salary.
  const knownFloor = Number.isSafeInteger(floor) && floor > 0;
  const belowMinimum = knownFloor && prefs.monthlyMinCny > 0 && floor < prefs.monthlyMinCny;
  const aboveMaximum = knownFloor && prefs.monthlyMaxCny > 0 && floor > prefs.monthlyMaxCny;
  if (prefs.monthlyMinCny > 0 || prefs.monthlyMaxCny > 0) {
    if (!knownFloor) review.push('薪资下限待核实');
    else if (belowMinimum) excluded.push('薪资下限不足');
    else if (aboveMaximum) excluded.push('岗位月薪起点超出上限');
  }
  const degreeFit = educationFit(job.education, prefs.educationMax);
  if (degreeFit === 'outside') excluded.push('岗位学历高于上限');
  if (degreeFit === 'unknown') review.push('岗位学历待核实');
  const sizeFit = companySizeFit(job.companySize, prefs.companySize);
  const partialSize = prefs.companySize?.mode === 'require' && sizeFit === 'partial';
  if (prefs.companySize?.mode === 'require' && sizeFit !== 'match') {
    if (sizeFit === 'outside') excluded.push('公司人数范围不符');
    else if (partialSize) review.unshift('公司人数范围跨越所选区间，需核实实际人数');
    else review.push('公司人数范围待核实');
  }
  const { accepted, preferred } = prefs.schedule ?? normalizeWorkSchedule(null, prefs.doubleWeekend);
  const { schedule: workSchedule, evidence: workScheduleEvidence } = jobScheduleInfo(job);
  if (accepted.length && !accepted.includes(workSchedule)) {
    // A legacy "no" only rules out double weekends. It cannot tell the other workweeks apart.
    const knownNotDouble = job.doubleWeekend === 'no' && accepted.length === 1 && accepted[0] === 'double_weekend';
    if (workSchedule !== 'unknown' || knownNotDouble) excluded.push('作息不符');
    else review.push('作息待核实');
  }
  if (matchedRole !== undefined && !prefs.roles.includes('不限') && !prefs.roles.includes(matchedRole)) {
    excluded.push('超出已选方向');
  }
  const status = excluded.length ? 'excluded' : review.length ? 'review' : 'eligible';
  const categories = reviewCategories({ assessment: { status }, screenReasons: review });
  const reviewAllowed = status === 'review' && !partialSize && allowsReview(categories, prefs.allowReviewCategories);
  return {
    status, reviewCategories: categories, reviewAllowed, applicationAllowed: status === 'eligible' || reviewAllowed,
    reasons: [...excluded, ...review],
    salaryRangeMatches: knownFloor && !belowMinimum && !aboveMaximum,
    ...geo,
    locationUnresolved,
    companyMode: company,
    interviewExcluded: rule?.source === 'interview',
    interviewId: rule?.interviewId,
    educationFit: degreeFit,
    companySizeFit: sizeFit,
    workSchedule,
    workScheduleEvidence,
    workScheduleReview: workSchedule === 'unknown' ? (workScheduleEvidence ? '作息描述需确认' : job.description ? '详情未明确作息' : '尚未采集岗位详情') : null,
    preferredSchedule: workSchedule === preferred,
    priorityNote: preferred && !accepted.length && workSchedule === 'unknown' ? '作息待核实' : null,
  };
}

export function savedMatchAssessment(job) {
  if (!job.match || job.matchStale) return null;
  const {level, reason, reviewCategories: categories} = job.match;
  if (level === 'low') {
    const unresolved = unresolvedExclusion(reason);
    return unresolved ? {status:'review',reason:unresolved.reason,reviewCategories:[unresolved.category]} : {status:'excluded',reason};
  }
  if (level === 'review') return {status:'review',reason,reviewCategories:categories?.length ? categories : ['岗位匹配']};
  return {status:'matched',reason};
}

export function listJobs(db, platform, override, jobIds) {
  if (!db) return [];
  const prefs = effectivePrefs(db, override);
  // A one-off hard filter is checked by screen. The stored assessment is
  // still tied to the persisted profile and to the current semantic criteria.
  const savedPrefs = Object.keys(override ?? {}).length ? effectivePrefs(db) : prefs;
  const context = locationContext(db);
  const resumeId = currentResumeRow(db)?.id;
  const ids = JSON.stringify(jobIds);
  const rows = db.prepare(`
    SELECT body, first_seen, last_seen FROM jobs
    WHERE (? IS NULL OR platform = ?) AND (? = '[]' OR job_id IN (SELECT value FROM json_each(?)))
    ORDER BY last_seen DESC, first_seen DESC
  `).all(platform ?? null, platform ?? null, ids, ids);
  const jobs = rows.map(row => {
    const job = JSON.parse(row.body);
    const fit = screen(job, prefs, undefined, context);
    const matchStale = Boolean(job.match && (job.match.resumeId !== resumeId ||
      !sameAssessmentInputs(job, prefs, savedPrefs) ||
      (fit.salaryRangeMatches && ['low', 'review'].includes(job.match.level) && obsoleteSalaryReason(job.match.reason))));
    const item = { ...job, firstSeen: row.first_seen, lastSeen: row.last_seen, matchStale, screen: fit };
    return { ...item, applicationCheck: applicationDecision(fit, savedMatchAssessment(item), prefs) };
  });
  const tier = { eligible: 0, review: 1, excluded: 2 };
  const rank = job => {
    const fit = job.screen;
    return (fit.companyMode === 'prefer' ? 10 : fit.companyMode === 'avoid' ? -10 : 0)
      + Number(fit.nearby) * 2 + Number(fit.preferredArea) * 2
      + Number(prefs.companySize?.mode === 'prefer' && fit.companySizeFit === 'match')
      + Number(fit.preferredSchedule)
      + (job.matchStale ? 0 : ({ high: 4, medium: 2, low: -2 }[job.match?.level] ?? 0));
  };
  const byDistance = prefs.maxDistanceKm != null || prefs.preferredDistanceKm != null;
  return jobs.sort((a,b) => tier[a.screen.status] - tier[b.screen.status] || rank(b) - rank(a)
    || (byDistance ? (a.screen.distanceKm ?? Infinity) - (b.screen.distanceKm ?? Infinity) : 0));
}

function matchBasis(job, prefs) {
  const fields = ['title','description','company','location','address','salaryLabel','monthlyMinCny',
    'education','doubleWeekend','companySize','industry','companyType'];
  return createHash('sha256').update(JSON.stringify([fields.map(key => job[key]), prefs.roles,
    prefs.required, prefs.preferred])).digest('hex');
}

// A search can use a different role or resume from the saved match. Keep its
// judgment in the round, and re-evaluate hard filters with today's preferences.
export function roundMatchBasis(job, prefs, resumeId) {
  return createHash('sha256').update(JSON.stringify([resumeId, matchBasis(job, prefs)])).digest('hex');
}

export function currentAssessment(job, observation, prefs, resumeId) {
  const saved = savedMatchAssessment(job);
  const recent = observationAssessment(observation);
  // Uncertain receipts survive changes of resume or search direction.
  if (recent?.reviewCategories?.includes('投递状态')) return recent;
  if (!recent || (saved && job.match.assessedAt >= observation.observedAt)) return saved;
  if (observation.matchBasis && observation.matchBasis !== roundMatchBasis(job, prefs, resumeId)) return saved;
  if (!observation.matchBasis && job.matchStale && recent.status === 'matched') return saved;
  return recent;
}

// A permitted unknown can qualify a current match, but a search report alone
// cannot replace the saved resume assessment. Authorization is checked separately.
export function currentApplicationCheck(job, observation, prefs, resumeId, { verifiedUnsent = false } = {}) {
  const model = currentAssessment(job, observation, prefs, resumeId);
  const fit = applicationDecision(job.screen, model, prefs);
  // A high match never clears earlier delivery evidence. Only a verified
  // conversation with no resume sent can reopen a formal application.
  const already = observation?.assessment.status === 'already' && !verifiedUnsent;
  const decision = already && fit.status !== 'excluded'
    ? { ...fit, status:'already', reason:observation.assessment.reason, allowed:false, reviewAllowed:false }
    : fit;
  const hasDetail = typeof job.description === 'string' && !!job.description.trim();
  const ready = decision.allowed && hasDetail && !job.matchStale && ['high','medium'].includes(job.match?.level)
    && (model?.status === 'matched' || (model?.status === 'review' && decision.reviewAllowed));
  return { model, decision, hasDetail, ready, already };
}

// All facts used by a detailed review, excluding capture times and UI state.
function detailFacts(job) {
  return [job.availability?.status,job.district,job.workSchedule,job.workScheduleEvidence,job.monthlyMaxCny,
    job.companyProfile,job.workplaceCoordinates?.map(({lat,lng,crs})=>[lat,lng,crs])];
}

function contentBasis(job, base) {
  return createHash('sha256').update(JSON.stringify([base,...detailFacts(job)])).digest('hex');
}

// A positive resume comparison survives changes to hard filters, which screen()
// rechecks on every read. Older and negative assessments can mix in filter reasons.
function sameAssessmentInputs(job, prefs, savedPrefs) {
  const base = matchBasis(job, prefs);
  if (job.match.contentBasis) return job.match.contentBasis === contentBasis(job, base);
  return job.match.basis === base && (!job.match.reuseBasis || sameMatchInputs(job, savedPrefs));
}

function reuseBasis(job, prefs, legacy = false) {
  const { greeting, followupDays, maxFollowups, ...criteria } = prefs;
  // Review permissions affect action eligibility, not the resume/JD comparison.
  // Keep the key in place for compatibility with existing default profiles.
  if (!legacy) criteria.allowReviewCategories = [];
  return createHash('sha256').update(JSON.stringify([matchBasis(job,prefs),criteria,...detailFacts(job)])).digest('hex');
}

function sameMatchInputs(job, prefs) {
  const saved = job.match.reuseBasis;
  return saved === reuseBasis(job, prefs)
    || (prefs.allowReviewCategories?.length > 0 && saved === reuseBasis(job, prefs, true));
}

function recent(value, now) {
  const age = now - Date.parse(value);
  return age >= 0 && age < 24*60*60_000;
}

export function recentDetail(job, now) {
  return typeof job.description === 'string' && !!job.description.trim() && recent(job.detailCheckedAt, now);
}

export function reusableMatch(job, prefs, resumeId, now=Date.now(), initial) {
  const match = job.match;
  if (!match || job.matchStale || match.resumeId!==resumeId || job.availability?.status==='closed') return null;
  if (!recent(match.assessedAt, now) || !recentDetail(job, now)) return null;
  // After a preference change, require both the current listing and the stored
  // detail to pass before skipping the detail visit. Sparse cards need a recheck.
  const screened = initial === 'eligible' && job.screen?.status === 'eligible' && match.contentBasis && job.matchStale === false;
  if (!screened && !sameMatchInputs(job,prefs)) return null;
  return savedMatchAssessment(job);
}

export function saveMatches(db, inputs, runId) {
  return transaction(db, () => writeMatches(db,inputs,runId));
}

export function writeMatches(db, inputs, runId) {
  if (!Array.isArray(inputs)) throw new Error('匹配分析应为列表');
  const current = currentResumeRow(db)?.id;
  const prefs = effectivePrefs(db);
  const lookup = db.prepare('SELECT body FROM jobs WHERE platform=? AND job_id=?');
   const update = db.prepare('UPDATE jobs SET body=? WHERE platform=? AND job_id=?');
   for (const input of inputs) {
     const platform = platformId(input.platform);
     const id = requiredString(input.id, '岗位 ID');
     const row = lookup.get(platform, id);
     if (!row) throw new Error('先保存岗位');
     if (!current || current !== input.resumeId) throw new Error('请使用当前简历重新分析');
     const job = JSON.parse(row.body);
     job.match = {
       resumeId: current, level: choice(input.level, ['high', 'medium', 'low', 'review'], '匹配程度'),
       strengths: stringList(input.strengths, '匹配优势'), gaps: stringList(input.gaps ?? [], '潜在不足'),
       reason: requiredString(input.reason, '匹配依据'), advice: requiredString(input.advice, '建议'),
       role: requiredString(input.role, '岗位方向'), basis: matchBasis(job, prefs), reuseBasis:reuseBasis(job,prefs), assessedAt: new Date().toISOString(),
     };
     if (['high','medium'].includes(job.match.level)) {
       job.match.contentBasis = contentBasis(job, job.match.basis);
     }
     if (job.match.level === 'review') {
       const categories = stringList(input.reviewCategories ?? ['岗位匹配'], '匹配待核实分类');
       job.match.reviewCategories = [...new Set(categories.map(label=>choice(label, reviewCategoryLabels, '待核实原因分类')))];
     }
     update.run(JSON.stringify(job), platform, id);
   }
   if (runId) for (const platform of new Set(inputs.map(row=>row.platform))) {
     recordActivity(db,runId,'match',platform,{rows:inputs.filter(row=>row.platform===platform)});
   }
   return { saved: inputs.length };
}
