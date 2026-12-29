import { randomUUID } from 'node:crypto';
import { saveSetting, setting, transaction } from './core.mjs';
import { resolveRunId } from './scheduler/state.mjs';

export function outboundStatus(db) {
  return setting(db, 'outbound', { paused:false, revision:null });
}

// Reservations and running plans are bound to one uninterrupted period of
// permission. Resuming never reactivates a previously prepared click.
export function checkOutbound(db, expected) {
  const current = outboundStatus(db);
  if (current.paused) throw new Error('已暂停所有外发，仍可搜岗、同步和保存草稿');
  if (expected !== undefined && expected !== current.revision) {
    throw new Error('外发曾暂停，请重新核对后登记');
  }
  return current.revision;
}

export function saveOutbound(db, input) {
  if (resolveRunId()) throw new Error('自动求职不能更改外发设置');
  if (typeof input?.paused !== 'boolean' || Object.keys(input).some(k=>!['paused','revision'].includes(k))) {
    throw new Error('请单独指定是否暂停所有外发');
  }
  return transaction(db, () => {
    const current = outboundStatus(db);
    if (!input.paused && current.revision !== input.revision) throw new Error('外发状态已变化，请刷新后重新核对');
    if (current.paused === input.paused) return current;
    const next = { paused:input.paused, revision:randomUUID() };
    saveSetting(db, 'outbound', next);
    if (next.paused) {
      // Return unconsumed approvals to the user. Stale approval IDs cannot
      // be claimed by the scheduler, even after a rapid pause and resume.
      const reviews = setting(db,'automationReviews',[]);
      if (reviews.length) saveSetting(db,'automationReviews',reviews.map(item=>item.dismissed ? item
        : { ...item, id:randomUUID(), approved:false }));
    }
    return next;
  });
}
