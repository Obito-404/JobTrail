import { requiredString, setting } from '../core.mjs';

export const runTimeout = 45 * 60_000;
export const readPlan = db => setting(db, 'automationPlan', null);
export const readState = db => setting(db, 'automationState', { runs: [], issues: [], last: {} });

// A worker's environment binds the run even when a caller omits the argument.
export function resolveRunId(runId) {
  const inherited = process.env.JOBTRAIL_RUN_ID;
  const bound = inherited == null ? undefined : requiredString(inherited, '运行 ID');
  if (runId == null) return bound;
  const explicit = requiredString(runId, '运行 ID');
  if (bound !== undefined && explicit !== bound) throw new Error('运行 ID 与后台任务不一致');
  return explicit;
}
