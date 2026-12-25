import { choice, platformId, requiredString, stringList } from './core.mjs';
import { listJobs, reusableMatch, roundMatchBasis } from './listings.mjs';
import { currentResumeRow, effectivePrefs } from './profile.mjs';
import { platforms } from './platforms.mjs';
import { jobKey } from './repair.mjs';
import { allowsReview, combineAssessment, reviewCategories, reviewCategoryLabels, summarizeReviewCategories, obsoleteSalaryReason, unresolvedExclusion } from './review-reasons.mjs';

// Correct only the obsolete salary judgment. Preserve other recorded screening
// reasons and independent resume assessments, including in historical reports.
export function correctSalaryOutcome(row, job) {
  if (!job?.screen.salaryRangeMatches || row.assessment.status === 'already') return row;
  const reasons = row.screenReasons ?? [];
  const screenChanged = reasons.some(obsoleteSalaryReason);
  const obsoleteResult = ['excluded', 'review'].includes(row.assessment.status) && obsoleteSalaryReason(row.assessment.reason);
  const obsoleteMatch = ['excluded', 'review'].includes(row.matchAssessment?.status) && obsoleteSalaryReason(row.matchAssessment.reason);
  if (!screenChanged && !obsoleteResult && !obsoleteMatch) return row;
  const remaining = reasons.filter(reason => !obsoleteSalaryReason(reason));
  const hardExcluded = remaining.filter(reason => !/待核实|需核实/.test(reason));
  const screen = { status: hardExcluded.length ? 'excluded' : remaining.length ? 'review' : 'eligible',
    reasons: [...hardExcluded, ...remaining.filter(reason => !hardExcluded.includes(reason))] };
  const matchAssessment = obsoleteMatch ? null : row.matchAssessment;
  const independentResult = !obsoleteResult && !reasons.includes(row.assessment.reason) && row.assessment;
  return { ...row, initial: screenChanged ? screen.status : row.initial,
    screenReasons: screen.reasons, matchAssessment: matchAssessment ?? null,
    assessment: combineAssessment(screen, matchAssessment ?? (independentResult || null)) };
}

function summarize(found, missingId, rows) {
  const result = {
    found, duplicates: found - missingId - rows.length, missingId, unique: rows.length,
    added: 0, existing: 0, unrecorded: 0,
    initial: { eligible: 0, review: 0, excluded: 0, already: 0, unscreened: 0 },
    final: { matched: 0, review: 0, excluded: 0, already: 0, unassessed: 0 },
    newMatched: 0, reviewAllowed: 0,
  };
  const reasons = new Map();
  for (const row of rows) {
    result[row.record]++;
    result.initial[row.initial]++;
    result.final[row.assessment.status]++;
    if (row.assessment.status === 'review' && row.reviewAllowed) result.reviewAllowed++;
    if (row.record === 'added' && row.assessment.status === 'matched') result.newMatched++;
    if (row.assessment.status === 'excluded') {
      const reason = row.assessment.reason;
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    }
  }
  result.exclusionReasons = [...reasons].map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason, 'zh-CN'));
  result.reviewCategories = summarizeReviewCategories(rows);
  return result;
}

function batchCheck(value) {
  if (value == null) return null;
  const status = choice(value.status, ['already', 'pending', 'excluded', 'detail', 'repeat', 'cached'], '本地检查结果');
  if (status === 'repeat') return null;
  if (status === 'already' || status === 'pending') return { status, reason: requiredString(value.reason, '此前处理依据') };
  return { status, initial: choice(value.initial, ['eligible', 'review', 'excluded'], '列表初筛结果'),
    reasons: stringList(value.reasons, '初筛依据') };
}

function searchOutcome(job, check, assessment) {
  if (!job) return { initial: 'unscreened', assessment: { status: 'unassessed' }, screenReasons: [], matchAssessment: null };
  const initial = check?.status === 'already' ? 'already' : check?.status === 'pending' ? 'review' : check?.initial ?? job.screen.status;
  if (check?.status === 'already' || assessment?.status === 'already') {
    return { initial, assessment: { status: 'already', reason: check?.status === 'already' ? check.reason : assessment.reason },
      screenReasons: [], matchAssessment: null };
  }
  if (check?.status === 'pending') {
    return { initial, assessment: { status: 'review', reason: check.reason }, screenReasons: [check.reason], matchAssessment: null };
  }
  // Until the detail is assessed, the list check is the actual screening result.
  const screen = !assessment && check ? { status: check.initial, reasons: check.reasons } : job.screen;
  return correctSalaryOutcome({ initial, assessment: combineAssessment(screen, assessment), screenReasons: screen.reasons,
    matchAssessment: assessment ?? null }, job);
}

// Keep the list check from collection time. Later detail saves or a successful
// submission in the same round must not turn that observation into an old job.
export function searchGroups(db, input) {
  const { observed, receipts, assessments = [], override = {} } = input ?? {};
  if (!observed || typeof observed !== 'object' || Array.isArray(observed)) {
    throw new Error('按平台提供本轮实际观察的岗位 ID 列表');
  }
  if (!Array.isArray(receipts) || !Array.isArray(assessments)) {
    throw new Error('入库回执和匹配核对结果应为列表');
  }
  if (!override || typeof override !== 'object' || Array.isArray(override)) throw new Error('本轮条件应为对象');

  const recorded = new Map();
  for (const receipt of receipts) {
    const key = jobKey(platformId(receipt?.platform), requiredString(receipt.id, '入库岗位 ID'));
    const wasNew = choice(receipt.wasNew, [true, false], '本轮是否新收录');
    const previous = recorded.get(key);
    const check = batchCheck(receipt.check);
    recorded.set(key, { wasNew: previous?.wasNew === true || wasNew,
      check: previous?.check?.status === 'pending' ? check ?? previous.check : previous?.check ?? check });
  }

  const checked = new Map();
  for (const assessment of assessments) {
    const key = jobKey(platformId(assessment?.platform), requiredString(assessment.id, '核对岗位 ID'));
    const result = {
      status: choice(assessment.status, ['matched', 'review', 'excluded', 'already'], '本轮匹配结果'),
      reason: requiredString(assessment.reason, '本轮匹配依据'),
    };
    const unresolved = result.status === 'excluded' ? unresolvedExclusion(result.reason) : null;
    if (unresolved) {
      result.status = 'review';
      result.reason = unresolved.reason;
      result.reviewCategories = [unresolved.category];
    }
    if (result.status === 'review' && assessment.reviewCategories != null) {
      const labels = stringList(assessment.reviewCategories, '待核实原因分类')
        .map(label => choice(label, reviewCategoryLabels, '待核实原因分类'));
      result.reviewCategories = [...new Set([...(result.reviewCategories ?? []), ...labels])];
    }
    checked.set(key, result);
  }

  const prefs = effectivePrefs(db, override);
  const resumeId = currentResumeRow(db)?.id;
  const groups = [];
  for (const [platform, occurrences] of Object.entries(observed)) {
    const name = platforms[platformId(platform)].name;
    if (!Array.isArray(occurrences)) throw new Error('岗位 ID 应为列表');
    const ids = occurrences.filter(id => id !== null).map(id => requiredString(id, '观察到的岗位 ID'));
    const unique = [...new Set(ids)];
    const jobs = unique.length ? listJobs(db, platform, override, unique) : [];
    const stored = new Map(jobs.map(job => [job.id, job]));
    const rows = unique.map(id => {
      const key = jobKey(platform, id);
      const job = recorded.has(key) ? stored.get(id) : null;
      const receipt = recorded.get(key);
      const record = job ? (receipt.wasNew ? 'added' : 'existing') : 'unrecorded';
      const cached = job && receipt?.check?.status==='cached' && !job.matchStale
        ? reusableMatch(job,prefs,job.match?.resumeId) : null;
      const outcome = searchOutcome(job, receipt?.check, checked.get(key) ?? cached);
      if (outcome.matchAssessment) outcome.matchBasis = roundMatchBasis(job, prefs, resumeId);
      const categories = reviewCategories(outcome);
      return { id, record, ...outcome, reviewAllowed: outcome.assessment.status === 'review' && allowsReview(categories, prefs.allowReviewCategories) };
    });
    groups.push({ platform, name, found: occurrences.length, missingId: occurrences.length - ids.length, rows });
  }
  return groups;
}

export function summarizeSearch(groups) {
  return {
    total: summarize(groups.reduce((sum, group) => sum + group.found, 0),
      groups.reduce((sum, group) => sum + group.missingId, 0), groups.flatMap(group => group.rows)),
    platforms: groups.map(({ platform, name, found, missingId, rows }) => ({ platform, name, ...summarize(found, missingId, rows),
      reviewAllowedIds: rows.filter(row => row.assessment.status === 'review' && row.reviewAllowed).map(row => row.id) })),
  };
}

export function searchReport(db, input) {
  return summarizeSearch(searchGroups(db, input));
}
