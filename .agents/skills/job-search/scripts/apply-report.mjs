import { choice, platformId, requiredString } from './core.mjs';
import { platforms } from './platforms.mjs';

function actionFor(lookup, actionId, platform, jobId) {
  const action = lookup?.get(actionId);
  if (!action || action.platform !== platform) return null;
  const related = action.kind === 'apply' ? action.target : JSON.parse(action.body).jobId;
  return related === jobId ? action : null;
}

function outcome(actions, target) {
  const kinds = new Set(actions.filter(action => action?.status === 'verified').map(action => action.kind));
  if (kinds.has('apply')) return { status: 'applied' };
  if (kinds.has('resume_sent')) return { status: 'resumeSent' };

  if (actions.includes(null)) return { status: 'pending', reason: '动作与岗位关联待核实' };
  const pending = actions.find(action => action.status === 'pending');
  if (pending || target.status === 'pending') {
    return { status: 'pending', reason: pending?.evidence || target.reason || '平台回执待核实' };
  }
  const failed = actions.find(action => action.status === 'failed');
  if (kinds.has('contact') || kinds.has('message')) {
    return { status: 'contactOnly', reason: failed?.evidence || target.reason || null };
  }
  if (failed || target.status === 'failed') {
    return { status: 'failed', reason: failed?.evidence || target.reason || '操作未成功' };
  }
  return { status: target.status, reason: target.reason };
}

function summarize(rows) {
  const counts = {
    planned: rows.length, applied: 0, resumeSent: 0, contactOnly: 0,
    already: 0, pending: 0, failed: 0, skipped: 0, unprocessed: 0,
  };
  for (const row of rows) counts[row.status]++;
  return { ...counts, sent: counts.applied + counts.resumeSent };
}

// Only action IDs from this round's actual operations may establish a new send.
// An older application discovered on the page is recorded as an explicit skip.
export function normalizeTargets(input) {
  const targets = input?.targets;
  if (!targets || typeof targets !== 'object' || Array.isArray(targets)) {
    throw new Error('按平台提供本轮计划投递的岗位及动作回执');
  }
  const normalized = {};
  for (const [platform, entries] of Object.entries(targets)) {
    platformId(platform);
    if (!Array.isArray(entries)) throw new Error('投递目标应为列表');
    const byId = new Map();
    for (const entry of entries) {
      const id = requiredString(entry?.id, '投递岗位 ID');
      const target = byId.get(id) ?? { actionIds: new Set(), status: 'unprocessed', reason: null };
      const ids = entry.actionIds ?? [];
      if (!Array.isArray(ids) || ids.some(value => !Number.isSafeInteger(value) || value <= 0)) {
        throw new Error('填写本轮动作的有效 ID 列表');
      }
      for (const value of ids) target.actionIds.add(value);
      if (entry.status !== undefined) {
        target.status = choice(entry.status, ['already', 'pending', 'failed', 'skipped', 'unprocessed'], '投递目标状态');
        target.reason = null;
      }
      if (entry.reason != null) target.reason = requiredString(entry.reason, '操作结果或跳过原因');
      byId.set(id, target);
    }
    normalized[platform] = [...byId].map(([id, target]) => ({ id, ...target, actionIds: [...target.actionIds] }));
  }
  return normalized;
}

export function applicationGroups(db, targets) {
  const lookup = db?.prepare('SELECT platform, kind, target, body, status, evidence FROM actions WHERE id = ?');
  const groups = [];
  for (const [platform, entries] of Object.entries(targets)) {
    const name = platforms[platform].name;
    const rows = entries.map(({ id, ...target }) => {
      const actions = target.actionIds.map(actionId => actionFor(lookup, actionId, platform, id));
      return { platform, id, ...outcome(actions, target) };
    });
    groups.push({ platform, name, rows });
  }
  return groups;
}

export function summarizeApplicationGroups(groups) {
  const rows = groups.flatMap(group => group.rows);
  return {
    total: summarize(rows),
    platforms: groups.map(({ platform, name, rows }) => ({ platform, name, ...summarize(rows) })),
    attention: rows.filter(row => ['pending', 'failed', 'skipped', 'unprocessed'].includes(row.status)
      || (row.status === 'contactOnly' && row.reason)),
  };
}

export function summarizeApplications(db, targets) {
  return summarizeApplicationGroups(applicationGroups(db, targets));
}

export function applyReport(db, input) {
  return summarizeApplications(db, normalizeTargets(input));
}
