import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import gcoord from 'gcoord';
import {
  listActions, listHistory, listJobs, listPipeline, openStore, progressStages, workplaceAddressKey,
} from '../.agents/skills/job-search/scripts/store.mjs';
import { platforms } from '../.agents/skills/job-search/scripts/platforms.mjs';

export const dataDirectory = override => resolve(override ?? (process.env.LOCALAPPDATA
  ? join(process.env.LOCALAPPDATA, 'JobTrail') : join(homedir(), '.jobtrail')));
export const dashboardTemplate = new URL('./index.template.html', import.meta.url);

const jobKey = (platform, id) => JSON.stringify([platform, id]);
const key = (item, id) => JSON.stringify([item.platform, item.account, id]);
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });
const jobHosts = new Set(['www.zhipin.com', 'www.liepin.com', 'www.zhaopin.com', 'jobs.51job.com']);
const coordinateSystems = { wgs84: gcoord.WGS84, gcj02: gcoord.GCJ02, bd09: gcoord.BD09 };

function publicJobUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !jobHosts.has(url.hostname) || !/\.s?html$/i.test(url.pathname)) return null;
    return `${url.origin}${url.pathname}`;
  } catch {
    return null;
  }
}

function proof(value) {
  return value?.replace(/https?:\/\/\S+/gi, '[链接]')
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[手机号]')
    .replace(/[\w.+-]+@[\w.-]+\.[\w.-]+/g, '[邮箱]').slice(0, 350) ?? null;
}

function addIndex(index, id, entry) {
  if (!index.has(id)) index.set(id, entry);
  else if (index.get(id) !== entry) index.set(id, null);
}

function summarizePlatforms(jobs, records, events, latest) {
  const summary = Object.fromEntries(Object.entries(platforms).map(([platform, { name }]) => [platform, {
    name, savedJobs: 0, tracked: 0, resumesSent: 0, contactOnly: 0, readWithoutReply: 0, pendingApplications: 0,
    stages: Object.fromEntries([...progressStages, 'unknown'].map(stage => [stage, 0])),
    lastCheckedAt: latest[platform] ?? null,
  }]));
  for (const job of jobs) {
    if (Object.hasOwn(summary, job.platform)) summary[job.platform].savedJobs += 1;
  }
  for (const record of records) {
    if (!Object.hasOwn(summary, record.platform)) continue;
    const counts = summary[record.platform];
    const sent = record.applied || record.resumeSent;
    counts.tracked += 1;
    if (sent) counts.resumesSent += 1;
    if (!sent && record.contacted) counts.contactOnly += 1;
    if (record.read === true) counts.readWithoutReply += 1;
    const stage = Object.hasOwn(counts.stages, record.stage) ? record.stage : 'unknown';
    counts.stages[stage] += 1;
  }
  for (const event of events) {
    if (event.kind === 'apply' && event.result === 'pending' && Object.hasOwn(summary, event.platform)) {
      summary[event.platform].pendingApplications += 1;
    }
  }
  return summary;
}

function workplaceJobs(jobs) {
  return jobs.map(job => {
    const addresses = [...new Set((Array.isArray(job.address) ? job.address : [job.address])
      .filter(address => typeof address === 'string' && address.trim()).map(address => address.trim()))];
    const office = typeof job.companyProfile?.officeAddress === 'string' ? job.companyProfile.officeAddress.trim() : '';
    const coordinates = new Map((job.workplaceCoordinates ?? []).map(point => [workplaceAddressKey(point.address), point]));
    const kind = addresses.length || coordinates.has(null) ? 'work' : office ? 'office' : 'unknown';
    const locations = addresses.length ? addresses : [kind === 'office' ? office : null];
    const places = locations.map(address => {
      const addressKey = workplaceAddressKey(address);
      const place = {
        id: createHash('sha256').update(JSON.stringify(addressKey
          ? [job.location ?? '', addressKey] : [job.platform, job.id])).digest('hex').slice(0, 24),
        address, kind,
      };
      const native = kind === 'work' ? coordinates.get(addressKey) : null;
      if (native && Object.hasOwn(coordinateSystems, native.crs)) {
        const [lng, lat] = gcoord.transform([native.lng, native.lat], coordinateSystems[native.crs], gcoord.WGS84);
        place.point = { lat, lng, source: 'platform' };
      }
      return place;
    });
    return {
      platform: job.platform, id: job.id, company: job.company, title: job.title,
      city: job.location ?? null, url: publicJobUrl(job.url), places,
    };
  });
}

function buildSnapshot(db) {
  const savedJobs = listJobs(db, undefined, {}, []);
  const jobs = new Map(savedJobs.map(job => [jobKey(job.platform, job.id), job]));
  const history = new Map(listHistory(db, undefined, undefined, []).map(event => [event.id, event]));
  const pipeline = listPipeline(db, undefined, undefined, [], {});
  const byJob = new Map();
  const byThread = new Map();
  const latest = {};

  function observe(platform, time) {
    if (time && time > (latest[platform] ?? '')) latest[platform] = time;
  }

  const records = pipeline.map((entry, id) => {
    const job = jobs.get(jobKey(entry.platform, entry.jobId));
    const record = {
      id, platform: entry.platform, company: entry.company ?? job?.company ?? null,
      title: entry.title ?? job?.title ?? null, recruiter: entry.recruiter ?? null,
      city: job?.location ?? null, url: publicJobUrl(entry.jobUrl) ?? publicJobUrl(job?.url),
      applied: entry.applied, resumeSent: entry.resumeSent, contacted: entry.contacted,
      stage: entry.stage ?? 'unknown', stageAt: entry.stageCheckedAt, stageProof: proof(entry.stageEvidence),
      read: entry.readWithoutReply, readAt: entry.readCheckedAt,
      lastOutboundAt: entry.lastOutboundAt ?? null, events: [],
    };
    if (entry.jobId) addIndex(byJob, key(entry, entry.jobId), record);
    if (entry.threadId) addIndex(byThread, key(entry, entry.threadId), record);
    observe(entry.platform, entry.stageCheckedAt);
    observe(entry.platform, entry.readCheckedAt);
    return record;
  });

  // Older history entries can carry a thread that differs from the latest progress observation.
  for (const event of history.values()) {
    if (event.jobId && event.threadId) {
      const record = byJob.get(key(event, event.jobId));
      if (record) addIndex(byThread, key(event, event.threadId), record);
    }
  }

  const events = listActions(db, undefined, undefined, []).map(row => {
    const action = row.body;
    const known = history.get(row.id);
    const isApply = action.kind === 'apply';
    const jobId = isApply ? action.target : action.jobId;
    const threadId = isApply ? action.threadId : action.target;
    const record = (jobId && byJob.get(key(action, jobId)))
      ?? (threadId && byThread.get(key(action, threadId)));
    const job = jobId ? jobs.get(jobKey(action.platform, jobId)) : null;
    const event = {
      id: row.id, record: record?.id ?? null, platform: action.platform, kind: action.kind,
      result: row.status, followup: action.kind === 'message' && action.operation?.startsWith('follow-up:'),
      date: action.eventDate ?? null, at: action.eventAt ?? null,
      loggedAt: row.created_at, dateLabel: action.dateLabel ?? null,
      company: known?.company ?? action.company ?? record?.company ?? job?.company ?? action.job?.company ?? null,
      title: known?.title ?? action.title ?? record?.title ?? job?.title ?? action.job?.title ?? null,
      city: record?.city ?? job?.location ?? action.job?.location ?? null,
      url: publicJobUrl(known?.jobUrl ?? action.jobUrl) ?? record?.url ?? publicJobUrl(job?.url ?? action.job?.url),
      proof: proof(row.evidence),
    };
    if (record) {
      record.city ??= event.city;
      record.events.push(event);
    }
    return event;
  });

  for (const record of records) {
    const activity = record.events.filter(event => event.result === 'verified' && event.date);
    record.lastDay = activity.map(event => event.date).sort().at(-1) ?? null;
    record.lastAt = activity.filter(event => event.date === record.lastDay)
      .map(event => event.at).filter(Boolean).sort().at(-1) ?? null;
    if (record.lastOutboundAt && day.format(new Date(record.lastOutboundAt)) >= (record.lastDay ?? '')) {
      const outboundDay = day.format(new Date(record.lastOutboundAt));
      if (outboundDay > (record.lastDay ?? '') || record.lastOutboundAt > (record.lastAt ?? '')) {
        record.lastDay = outboundDay;
        record.lastAt = record.lastOutboundAt;
      }
    }
    delete record.lastOutboundAt;
    record.events = record.events.map(event => event.id);
  }
  for (const event of events) {
    if (event.record !== null) event.city ??= records[event.record].city;
  }

  const platformStats = summarizePlatforms(savedJobs, records, events, latest);
  return {
    generatedAt: new Date().toISOString(), savedJobs: savedJobs.length, latest,
    platformStats, records, events, workplaceJobs: workplaceJobs(savedJobs),
  };
}

export function readSnapshot(directory) {
  const db = openStore(DatabaseSync, directory, false);
  try {
    db?.exec('BEGIN');
    const snapshot = buildSnapshot(db);
    db?.exec('COMMIT');
    return snapshot;
  } finally {
    db?.close();
  }
}

export function refreshPage(snapshot) {
  const path = new URL('./index.html', import.meta.url);
  const temporary = new URL(`./index.${randomUUID()}.next.html`, import.meta.url);
  try {
    const html = readFileSync(dashboardTemplate, 'utf8');
    const dataTag = /(<script type="application\/json" id="jobtrail-data">)[\s\S]*?(<\/script>)/;
    if (!dataTag.test(html)) throw new Error('Dashboard data section was not found.');
    const data = JSON.stringify(snapshot).replaceAll('<', '\\u003c');
    writeFileSync(temporary, html.replace(dataTag, (_, start, end) => `${start}${data}${end}`), 'utf8');
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}
