import { guardedPage } from './access/browser.mjs';
import { DatabaseSync } from 'node:sqlite';
import { openStore, platformId, requiredString, saveSetting, setting, transaction } from './core.mjs';
import { collectDetail, placeholderCompany } from './detail-page.mjs';
import { workplacePatch } from './workplace-page.mjs';
import { saveJobs } from './listings.mjs';
import { jobKey, recordSync, repairPlan } from './repair.mjs';
import { employerKey } from './profile.mjs';
import { jobWorkSchedule } from './work-schedule.mjs';

// Run in the same ego-browser TaskSpace as the foreground search or history check.
// Do not keep a transaction open across page loads. Persist each confirmed job separately.
export async function supplement(page, options, collect = collectDetail) {
  const { directory, limit = 3, refresh = false, reason } = options;
  const platform = platformId(options.platform);
  const account = requiredString(options.account, '已核对的账号');
  const db = openStore(DatabaseSync, directory, true);
  try {
    const guarded=guardedPage(page,db,platform,options.runId);
    const plan = repairPlan(db, platform, account, { limit, refresh, reason });
    const items = [];
    let status = 'complete';
    for (const row of plan.items) {
      let result;
      try {
        result = await collect(guarded, row);
      } catch (error) {
        if (error.platformStatus) result={status:error.platformStatus==='blocked'?'verification':error.platformStatus};
        else if (/timeout|timed out/i.test(error.message)) result = { status: 'timeout' };
        else throw error;
      }
      const entry = { id: row.id, status: result.status };
      items.push(entry);
      if (['verification','login','limited'].includes(result.status)) {
        status = result.status === 'verification' ? 'blocked' : result.status;
        break;
      }
      const patch = result.patch;
      if (patch) {
        const current = db.prepare('SELECT body FROM jobs WHERE platform=? AND job_id=?').get(platform, row.id);
        const old = current && JSON.parse(current.body);
        const same = ['title', 'company'].every(key =>
          [old?.[key], row[key]].every(text => !text || key === 'company' && placeholderCompany(text) || employerKey(text) === employerKey(patch[key])));
        if (!same || patch.platform !== platform || patch.id !== row.id || patch.url !== row.url) {
          entry.status = 'review';
        } else if (old && !placeholderCompany(old.company) && row.reason !== 'refresh') {
          // Never replace a more detailed address, description or employer on a partial repair.
          const fields = { platform, id: row.id };
          for (const key of ['location','description','education','industry','companyType']) {
            if ((old[key] == null || key === 'description' && !old.description) && patch[key] != null) fields[key] = patch[key];
          }
          // A confirmed change in pay or employer size matters even on a partial repair.
          if (!old.detailCheckedAt || patch.detailCheckedAt >= old.detailCheckedAt) {
            if (patch.companySize) fields.companySize = patch.companySize;
            if (patch.salaryLabel) fields.salaryLabel = patch.salaryLabel;
            if (patch.monthlyMinCny != null) fields.monthlyMinCny = patch.monthlyMinCny;
          }
          if (jobWorkSchedule(old) === 'unknown' && patch.workScheduleEvidence && patch.workSchedule) {
            fields.workSchedule = patch.workSchedule;
            fields.workScheduleEvidence = patch.workScheduleEvidence;
          }
          if (!old.address?.length && patch.address) fields.address = patch.address;
          if (!old.companyProfile?.url && patch.companyProfile?.url) fields.companyProfile = patch.companyProfile;
          if (patch.availability) fields.availability = patch.availability;
          if (patch.workplaceCoordinates?.length) {
            Object.assign(fields, workplacePatch({ ...old, ...fields }, patch.workplaceCoordinates));
          }
          if (Object.keys(fields).length > 2) saveJobs(db, [fields]);
          if ((row.reason === 'coordinates' && !fields.workplaceCoordinates) ||
              (row.reason === 'address' && !fields.address) ||
              (row.reason === 'detail' && !fields.description && patch.availability?.status !== 'closed') ||
              (row.reason === 'schedule' && jobWorkSchedule({ ...old, ...fields }) === 'unknown' && patch.availability?.status !== 'closed')) {
            entry.status = 'incomplete';
          }
        } else {
          saveJobs(db, [patch]);
        }
      }
      if (!['found','closed'].includes(entry.status)) status = 'partial';
      transaction(db, () => {
        const attempts = setting(db, 'repairAttempts', {});
        attempts[jobKey(platform, row.id)] = { checkedAt: new Date().toISOString(), status: entry.status };
        saveSetting(db, 'repairAttempts', attempts);
      });
    }
    const saved = items.filter(row => ['found','closed'].includes(row.status)).length;
    if (items.length) recordSync(db, {
      platform, account, scope: 'repair', status, checkedAt: new Date().toISOString(),
      note: '本批查看 ' + items.length + ' 个岗位，核实 ' + saved + ' 个',
    });
    return { platform, status, saved, items, withoutLink: plan.withoutLink };
  } finally { db.close(); }
}
