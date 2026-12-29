import { screen } from './listings.mjs';
import { applicationDecision } from './review-reasons.mjs';

// A plan authorizes actions for one run. An existing, narrower account
// agreement can only constrain that scope. It never enables a sending kind.
export function accountLimit(profile,platform,account) {
  return profile.applyGrants.find(g=>g.platform===platform && g.account===account);
}

export function describeLimit(grant) {
  if (!grant) return null;
  const {roles,locations}=grant.scope;
  return [locations.join('、'),roles.join('、'),grant.maxPerDay!=null && '该账号每天最多 '+grant.maxPerDay+' 次']
    .filter(Boolean).join(' · ');
}

export function checkApplicationScope(db,grant,job,model,prefs,context,{role,account,day,dispatchId}) {
  const scope={...grant.scope,allowReviewCategories:grant.scope.allowReviewCategories ?? prefs.allowReviewCategories};
  const decision=applicationDecision(screen(job,scope,role,context),model,scope);
  if (!decision.allowed) {
    const cause=decision.reason || decision.reviewCategories.join('、');
    throw new Error('岗位须符合当前条件和已授权范围。账号投递限制为 '+describeLimit(grant)+(cause?'，'+cause:''));
  }
  if (grant.maxPerDay==null) return;
  const used=db.prepare(`
    SELECT count(*) AS count FROM actions WHERE platform = ? AND account = ?
    AND kind IN ('apply','contact') AND local_day = ? AND id <> ? AND status <> 'failed'
    AND json_extract(body, '$.authorization') = 'standing'
  `).get(job.platform,account,day,dispatchId ?? 0).count;
  if (used>=grant.maxPerDay) throw new Error('已达到该账号的每日投递上限 '+grant.maxPerDay+' 次');
}
