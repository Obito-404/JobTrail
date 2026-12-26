import { chinaDate, choice, nonnegativeInteger, now, requiredString, transaction } from './core.mjs';
import { correctSalaryOutcome, searchGroups, summarizeSearch } from './search-report.mjs';
import { listJobs } from './listings.mjs';
import { applicationGroups, normalizeTargets, summarizeApplicationGroups, summarizeApplications } from './apply-report.mjs';
import { listActions, listHistory } from './history.mjs';
import { platforms } from './platforms.mjs';
import { activeAccounts } from './profile.mjs';

// Only the stored round needs account attribution. Public daily statistics
// still aggregate by platform and native job ID, including historical accounts.
function bindAccounts(db, kind, data, input) {
  const accounts = new Map(activeAccounts(db).map(a => [a.platform,a.account]));
  if (kind === 'search') {
    for (const receipt of input.receipts) {
      if (!receipt.account) continue;
      const account = requiredString(receipt.account,'本轮搜岗账号');
      if (accounts.has(receipt.platform) && accounts.get(receipt.platform) !== account) {
        throw new Error('搜岗账号已变化，请按账号分别保存批次');
      }
      accounts.set(receipt.platform,account);
    }
    for (const group of data) group.account = accounts.get(group.platform);
  } else {
    const lookup = db.prepare('SELECT platform,account FROM actions WHERE id=?');
    for (const [platform,targets] of Object.entries(data)) {
      for (const item of targets) {
        const owners = new Set(item.actionIds.map(id => lookup.get(id)).filter(row => row?.platform === platform).map(row => row.account));
        if (owners.size > 1) throw new Error('请按账号分别保存投递批次');
        item.account = [...owners][0] ?? accounts.get(platform);
      }
    }
  }
}

// A round is a replaceable snapshot of the same search or application batch.
// Retries of an older revision must leave the newer snapshot and its day intact.
export function saveRoundReport(db, kind, input) {
  choice(kind, ['search', 'apply'], '统计类型');
  const id = requiredString(input.roundId, '本轮统计 ID');
  const revision = nonnegativeInteger(input.revision ?? 1, '统计版本');
  if (!revision) throw new Error('统计版本应为正整数');

  return transaction(db, () => {
    const previous = db.prepare('SELECT * FROM round_reports WHERE kind = ? AND round_id = ?').get(kind, id);
    let row = previous;
    if (!previous || revision > previous.revision) {
      const data = kind === 'search' ? searchGroups(db, input) : normalizeTargets(input);
      bindAccounts(db, kind, data, input);
      const time = now();
      row = { kind, round_id: id, local_day: previous?.local_day ?? time.localDay,
        revision, updated_at: time.iso, body: JSON.stringify(data) };
      db.prepare(`
        INSERT INTO round_reports (kind, round_id, local_day, revision, updated_at, body)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(kind, round_id) DO UPDATE SET revision = excluded.revision, updated_at = excluded.updated_at, body = excluded.body
      `).run(kind, id, row.local_day, revision, row.updated_at, row.body);
    }
    const body = JSON.parse(row.body);
    const report = kind === 'search' ? summarizeSearch(body) : summarizeApplications(db, body);
    return { ...report, round: { id, day: row.local_day, revision: row.revision, updatedAt: row.updated_at } };
  });
}

function mergeSearch(groups, incoming, observedAt) {
  for (const group of incoming) {
    const combined = groups.get(group.platform) ?? { platform: group.platform, name: group.name,
      found: 0, missingId: 0, rows: new Map() };
    combined.found += group.found;
    combined.missingId += group.missingId;
    for (const row of group.rows) {
      const previous = combined.rows.get(row.id);
      let record = row.record;
      if (previous?.record === 'added') record = 'added';
      else if (record === 'unrecorded' && previous) record = previous.record;
      // A later search can skip a job successfully handled earlier that day.
      // Retain the actual match which led to that day's application.
      const result = row.assessment.status === 'already' && previous?.assessment.status === 'matched' ? previous : { ...row, observedAt };
      combined.rows.set(row.id, { ...result, record });
    }
    groups.set(group.platform, combined);
  }
}

const searchCounts = ({ exclusionReasons, reviewAllowedIds, ...counts }) => counts;

const jobIdentity = id => JSON.stringify(['job', id]);
const threadIdentity = row => JSON.stringify([row.platform, row.account, row.threadId]);
const outcomeRank = { unprocessed: 0, skipped: 1, already: 2, failed: 3, contactOnly: 4, pending: 5, resumeSent: 6, applied: 7 };

function actionDay(eventDate, eventAt) {
  if (eventDate) return eventDate;
  const date = eventAt && new Date(eventAt);
  return date && Number.isFinite(date.getTime()) ? chinaDate.format(date) : null;
}

function attemptedJob({body, status}) {
  if (!['pending', 'failed'].includes(status) || !['selected', 'standing'].includes(body.authorization)) return null;
  return body.kind === 'apply' ? body.target : body.kind === 'contact' ? body.jobId : null;
}

function dailyApplications(db, targets, day, rounds, history, actions, pipeline) {
  const groups = new Map(applicationGroups(db, targets).map(group => [group.platform, {
    platform: group.platform, name: group.name, planned: group.rows.length, planRecorded: true,
    rows: new Map(group.rows.map(row => [jobIdentity(row.id), row])),
  }]));

  const jobsByThread = new Map();
  for (const row of [...history, ...pipeline]) {
    if (!row.jobId || !row.threadId) continue;
    const key = threadIdentity(row);
    const jobs = jobsByThread.get(key) ?? new Set();
    jobs.add(row.jobId);
    jobsByThread.set(key, jobs);
  }

  function merge(platform, identity, id, status, detail = {}) {
    if (!Object.hasOwn(platforms, platform)) return;
    const group = groups.get(platform) ?? {
      platform, name: platforms[platform].name, planned: 0, planRecorded: false, rows: new Map(),
    };
    const previous = group.rows.get(identity);
    if (!previous || outcomeRank[status] > outcomeRank[previous.status]) {
      group.rows.set(identity, { platform, id, status, ...detail });
    } else if (outcomeRank[status] === outcomeRank[previous.status]) {
      group.rows.set(identity, { ...detail, ...previous });
    }
    groups.set(platform, group);
  }

  // Historical records imported today may describe an earlier send. Only the
  // confirmed actual day establishes an additional completed application.
  const historyStatuses = { apply: 'applied', resume_sent: 'resumeSent', contact: 'contactOnly' };
  for (const event of history) {
    if (actionDay(event.eventDate, event.eventAt) !== day || !Object.hasOwn(historyStatuses, event.kind)) continue;
    const jobs = jobsByThread.get(threadIdentity(event));
    const id = event.jobId ?? (jobs?.size === 1 ? [...jobs][0] : null);
    if (!id && !event.threadId) continue;
    const identity = id ? jobIdentity(id) : JSON.stringify(['thread', event.account, event.threadId]);
    merge(event.platform, identity, id, historyStatuses[event.kind], {
      account: event.account, threadId: event.threadId, company: event.company,
      title: event.title, url: event.jobUrl,
    });
  }
  // Count local attempts even before a round report exists. A first contact
  // has a temporary target until verification, so always use its stored job ID.
  for (const row of actions) {
    const id = attemptedJob(row);
    if (!id || actionDay(null, row.created_at) !== day) continue;
    merge(row.body.platform, jobIdentity(id), id, row.status, { reason: row.evidence });
  }

  const combined = [...groups.values()];
  const summary = summarizeApplicationGroups(combined.map(group => ({ ...group, rows: [...group.rows.values()] })));
  const actual = (counts, planned, planRecorded) => ({ ...counts, planned,
    outsidePlan: counts.planned - planned, planRecorded });
  return {
    total: actual(summary.total, combined.reduce((sum, group) => sum + group.planned, 0), rounds > 0),
    platforms: summary.platforms.map(counts => {
      const group = groups.get(counts.platform);
      return actual(counts, group.planned, group.planRecorded);
    }),
    rows: combined.flatMap(group => [...group.rows.entries()].map(([identity, row]) => ({ ...row, identity }))),
  };
}

// Daily counts retain successful matches. A live decision must instead see
// the last observation, including a later "already" or a revised prior day.
function collectLatestSearch(latest, jobs, groups, report) {
  for (const group of groups) {
    for (const row of group.rows) {
      const key = JSON.stringify([group.platform, row.id]);
      const job = jobs.get(key);
      if (!job) continue;
      const previous = latest.get(key);
      if (!previous || report.updated_at > previous.observedAt ||
          (report.updated_at === previous.observedAt && report.rowid > previous.rowid)) {
        latest.set(key, { ...correctSalaryOutcome(row, job), observedAt:report.updated_at, rowid:report.rowid });
      }
    }
  }
}

const hasReports = db => db?.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'round_reports'").get();

// Detail queries need only search results, without the pipeline or daily totals.
export function latestSearchObservations(db, jobs, accounts) {
  const latest = new Map();
  if (!jobs.length || !hasReports(db)) return latest;
  const active = new Map(accounts.map(a => [a.platform,a.account]));
  const selected = currentJobs(db, {jobs});
  const reports = db.prepare("SELECT rowid, updated_at, body FROM round_reports WHERE kind='search' ORDER BY updated_at DESC, rowid DESC");
  for (const report of reports.iterate()) {
    const groups = JSON.parse(report.body).filter(g => !g.account || !active.has(g.platform) || active.get(g.platform) === g.account);
    collectLatestSearch(latest, selected, groups, report);
    if (latest.size === selected.size) break;
  }
  return latest;
}

// Persisted search outcomes describe the conditions used in their own round.
// Application targets retain the action IDs so a later confirmation updates the day.
function mergeReports(reports, jobs, inScope = () => true, latestSearch) {
  const search = new Map();
  const targets = {};
  let searchRounds = 0;
  let applyRounds = 0;
  for (const report of reports) {
    const body = JSON.parse(report.body);
    if (report.kind === 'search') {
      searchRounds++;
      const groups = body.filter(group => inScope(group.platform,group.account));
      if (latestSearch) collectLatestSearch(latestSearch, jobs, groups, report);
      mergeSearch(search, groups, report.updated_at);
    } else {
      applyRounds++;
      for (const [platform, entries] of Object.entries(body)) {
        const rows = targets[platform] ??= [];
        rows.push(...entries.filter(item => inScope(platform,item.account,item.actionIds)));
      }
    }
  }
  return { search: [...search.values()].map(group => ({ ...group, rows: [...group.rows.values()].map(row =>
    correctSalaryOutcome(row, jobs.get(JSON.stringify([group.platform, row.id])))) })),
    targets: normalizeTargets({ targets }), searchRounds, applyRounds };
}

function currentJobs(db, sources) {
  return new Map((sources.jobs ?? listJobs(db, null, {}, [])).map(job => [JSON.stringify([job.platform, job.id]), job]));
}

export function latestSearchObservation(db, job, account) {
  const accounts = account ? [{platform:job.platform,account}] : [];
  return latestSearchObservations(db, [job], accounts).get(JSON.stringify([job.platform, job.id])) ?? null;
}

export function dailyRoundReport(db, day = chinaDate.format(new Date()), sources = {}) {
  const reports = hasReports(db) ? db.prepare(`
    SELECT kind, body, updated_at FROM round_reports WHERE local_day = ? ORDER BY updated_at, rowid
  `).all(day) : [];
  const { search, targets, searchRounds, applyRounds } = mergeReports(reports, currentJobs(db, sources));
  const found = summarizeSearch(search);
  const { rows, ...applied } = dailyApplications(db, targets, day, applyRounds,
    sources.history ?? listHistory(db, null, null, []), sources.actions ?? listActions(db, null, null, []), sources.pipeline ?? []);
  return {
    day, searchRounds, applyRounds, updatedAt: reports.at(-1)?.updated_at ?? null,
    search: { total: searchCounts(found.total), platforms: found.platforms.map(searchCounts) },
    apply: applied,
  };
}

// Preserve each day's observations, with the obsolete salary judgment corrected
// in the displayed report using the stored salary range and current preference.
export function dailyJobDetails(db, sources = {}, accounts = [], includeHistory = false) {
  const reports = hasReports(db) ? db.prepare(`
    SELECT rowid, kind, body, local_day, updated_at FROM round_reports ORDER BY local_day, updated_at, rowid
  `).all() : [];
  const active = new Map(accounts.map(a => [a.platform,a.account]));
  const allActions = sources.actions ?? listActions(db, null, null, []);
  let owners;
  let mixed = false;
  function inScope(platform, account, ids) {
    // Earlier releases stored receipt IDs but no account on application targets.
    if (!account && ids?.length && active.has(platform)) {
      owners ??= new Map(allActions.map(({id,body}) => [id,body]));
      const first = owners.get(ids[0]);
      if (first && ids.every(id => owners.get(id)?.platform === platform && owners.get(id).account === first.account)) {
        account = first.account;
      }
    }
    if (!account || !active.has(platform) || active.get(platform) === account) return true;
    mixed = true;
    return includeHistory;
  }
  const keep = row => inScope(row.platform,row.account);
  const history = (sources.history ?? listHistory(db, null, null, [])).filter(keep);
  const actions = allActions.filter(row => keep(row.body));
  const pipeline = (sources.pipeline ?? []).filter(keep);
  const jobs = currentJobs(db, sources);
  const days = new Map();
  for (const report of reports) {
    const rows = days.get(report.local_day) ?? [];
    rows.push(report);
    days.set(report.local_day, rows);
  }
  for (const event of history) {
    const date = actionDay(event.eventDate, event.eventAt);
    if (date && !days.has(date)) days.set(date, []);
  }
  for (const action of actions) {
    if (!attemptedJob(action)) continue;
    const date = actionDay(null, action.created_at);
    if (date && !days.has(date)) days.set(date, []);
  }
  const search = [];
  const apply = [];
  const latestSearch = new Map();
  for (const [date, rows] of [...days.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const merged = mergeReports(rows, jobs, inScope, latestSearch);
    for (const group of merged.search) {
      for (const row of group.rows) search.push({ date, platform: group.platform, ...row });
    }
    const result = dailyApplications(db, merged.targets, date, merged.applyRounds, history, actions, pipeline);
    for (const row of result.rows) apply.push({ date, ...row });
  }
  // Only a mixed-account dashboard needs both views.
  if (includeHistory && mixed) return { search, apply, current:dailyJobDetails(db,sources,accounts) };
  return { search, apply, latestSearch };
}
