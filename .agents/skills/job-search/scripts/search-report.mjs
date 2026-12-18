import { choice, platformId, requiredString } from './core.mjs';
import { listJobs } from './listings.mjs';
import { platforms } from './platforms.mjs';
import { jobKey } from './repair.mjs';

function finalAssessment(screen, assessment) {
  if (!screen) return { status: 'unassessed' };
  if (screen.status === 'excluded') return { status: 'excluded', reason: screen.reasons[0] };
  if (assessment?.status === 'excluded') return assessment;
  if (screen.status === 'review') return { status: 'review', reason: screen.reasons[0] };
  return assessment ?? { status: 'unassessed' };
}

function summarize(found, missingId, rows) {
  const result = {
    found, duplicates: found - missingId - rows.length, missingId, unique: rows.length,
    added: 0, existing: 0, unrecorded: 0,
    initial: { eligible: 0, review: 0, excluded: 0, unscreened: 0 },
    final: { matched: 0, review: 0, excluded: 0, unassessed: 0 },
    newMatched: 0,
  };
  const reasons = new Map();
  for (const row of rows) {
    result[row.record]++;
    result.initial[row.initial]++;
    result.final[row.assessment.status]++;
    if (row.record === 'added' && row.assessment.status === 'matched') result.newMatched++;
    if (row.assessment.status === 'excluded') {
      const reason = row.assessment.reason;
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    }
  }
  result.exclusionReasons = [...reasons].map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason, 'zh-CN'));
  return result;
}

// Search observations include every list occurrence. Save receipts can include
// later detail updates, so they only establish the local recording status.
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
    recorded.set(key, recorded.get(key) === true || wasNew);
  }

  const checked = new Map();
  for (const assessment of assessments) {
    const key = jobKey(platformId(assessment?.platform), requiredString(assessment.id, '核对岗位 ID'));
    checked.set(key, {
      status: choice(assessment.status, ['matched', 'review', 'excluded'], '本轮匹配结果'),
      reason: requiredString(assessment.reason, '本轮匹配依据'),
    });
  }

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
      const record = job ? (recorded.get(key) ? 'added' : 'existing') : 'unrecorded';
      return { id, record, initial: job?.screen.status ?? 'unscreened', assessment: finalAssessment(job?.screen, checked.get(key)) };
    });
    groups.push({ platform, name, found: occurrences.length, missingId: occurrences.length - ids.length, rows });
  }
  return groups;
}

export function summarizeSearch(groups) {
  return {
    total: summarize(groups.reduce((sum, group) => sum + group.found, 0),
      groups.reduce((sum, group) => sum + group.missingId, 0), groups.flatMap(group => group.rows)),
    platforms: groups.map(({ platform, name, found, missingId, rows }) => ({ platform, name, ...summarize(found, missingId, rows) })),
  };
}

export function searchReport(db, input) {
  return summarizeSearch(searchGroups(db, input));
}
