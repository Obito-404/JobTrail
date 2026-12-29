import { combineAssessment, obsoleteSalaryReason, observationAssessment } from './review-reasons.mjs';
import { currentAssessment, reusableMatch } from './listings.mjs';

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

// Daily counts retain successful matches. A live decision must instead see
// the last observation, including a later "already" or a revised prior day.
export function collectLatestSearch(latest, jobs, groups, report) {
  for (const group of groups) {
    for (const row of group.rows) {
      const key = JSON.stringify([group.platform, row.id]);
      const job = jobs.get(key);
      if (!job) continue;
      const previous = latest.get(key);
      const observedAt = row.observedAt ?? report.updated_at;
      if (!previous || observedAt > previous.observedAt ||
          (observedAt === previous.observedAt && report.rowid > previous.rowid)) {
        // A list-only update has no new judgment and cannot clear an earlier warning.
        const corrected = correctSalaryOutcome(row, job);
        if (corrected.assessment.status !== 'already' && !observationAssessment(corrected)) continue;
        latest.set(key, { ...corrected, observedAt, rowid:report.rowid });
      }
    }
  }
}

export const hasReports = db => db?.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'round_reports'").get();

// Detail queries need only search results, without the pipeline or daily totals.
export function latestSearchObservations(db, jobs, accounts) {
  const latest = new Map();
  if (!jobs.length || !hasReports(db)) return latest;
  const active = new Map(accounts.map(a => [a.platform,a.account]));
  const selected = new Map(jobs.map(job => [JSON.stringify([job.platform, job.id]), job]));
  const reports = db.prepare("SELECT rowid, updated_at, body FROM round_reports WHERE kind='search' ORDER BY updated_at DESC, rowid DESC");
  for (const report of reports.iterate()) {
    const groups = JSON.parse(report.body).filter(g => !g.account || !active.has(g.platform) || active.get(g.platform) === g.account);
    collectLatestSearch(latest, selected, groups, report);
    // A later batch in the same round need not have touched this job.
    if (latest.size === selected.size && [...latest.values()].every(row=>row.observedAt >= report.updated_at)) break;
  }
  return latest;
}

// Recheck the same live evidence both when collecting and when saving a round.
// A saved match establishes freshness, but later reviews still apply.
export function cachedAssessments(db, jobs, accounts, prefs, resumeId, initialFor) {
  const now = Date.now();
  const fresh = jobs.filter(job => reusableMatch(job, prefs, resumeId, now, initialFor?.(job.id)));
  const latest = latestSearchObservations(db, fresh, accounts);
  return new Map(fresh.map(job => {
    const row = latest.get(JSON.stringify([job.platform, job.id]));
    const result = row?.assessment.status === 'already' ? row.assessment : currentAssessment(job, row, prefs, resumeId);
    return [job.id, result];
  }));
}
