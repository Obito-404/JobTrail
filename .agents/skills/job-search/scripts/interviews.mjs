import { createHash, randomUUID } from 'node:crypto';
import { calendarDate, choice, employerKey, requiredString, saveSetting, setting, transaction } from './core.mjs';

export const interviewLabels = {
  scheduled: '已约面试', interviewing: '面试中', awaiting_result: '待面试结果', passed: '面试通过',
  offer: '已收到 Offer', accepted: '已接受 Offer', onboarded: '已入职',
  interview_failed: '面试未通过', declined: '我已拒绝', cancelled: '面试已取消', expired: '邀约已过期', needs_review: '结果待补录',
};
export const interviewStatuses = Object.keys(interviewLabels);
export const interviewCompanyRules = Symbol('interviewCompanyRules');
const skipCompany = status => status === 'interview_failed' || status === 'declined';
export const interviewEnded = status => skipCompany(status) || ['onboarded','cancelled','expired'].includes(status);

// Legacy entries have a single target. Keep it readable without migrating the database at startup.
export const interviewTargets = entry => entry?.targets ?? (entry?.target ? [entry.target] : []);
export const interviewGroup = status => interviewEnded(status) || status === 'needs_review' ? 'done'
  : ['offer','accepted'].includes(status) ? 'offer'
  : ['passed','awaiting_result'].includes(status) ? 'waiting' : 'upcoming';

export function readInterviews(db) {
  return setting(db, 'interviews', []).map(entry => {
    // Existing single-round entries stored their details at the top level.
    const { date = null, time = null, note = '', rounds = [{ date, time, note }], ...rest } = entry;
    return { ...rest, rounds };
  });
}

export function interviewTarget({ platform, account, jobId, threadId }) {
  const target = jobId ? ['job', jobId] : ['thread', threadId];
  return createHash('sha256').update(JSON.stringify([platform, account, ...target])).digest('hex');
}

export function interviewExclusions(db) {
  return readInterviews(db).filter(entry => skipCompany(entry.status) || entry.skipPending)
    .map(({ id, company }) => ({ name: company, mode: 'blocked', source: 'interview', interviewId: id }));
}

export class InterviewError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function normalizeRound(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InterviewError('请核对面试轮次。');
  const date = input.date == null || input.date === '' ? null : calendarDate(input.date, '面试日期');
  const time = input.time === '' ? null : input.time ?? null;
  if (time !== null && (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) {
    throw new InterviewError('请填写有效的面试时间。');
  }
  if (time && !date) throw new InterviewError('填写面试时间时，请同时选择日期。');
  const note = input.note ?? '';
  if (typeof note !== 'string' || note.length > 2000) throw new InterviewError('每轮备注最多 2000 字。');
  const { mode, place } = input;
  if (mode && !['视频面试','现场面试','电话面试','方式待确认'].includes(mode)) throw new InterviewError('请核对面试方式。');
  if (place != null && (typeof place !== 'string' || place.length > 300)) throw new InterviewError('地点或会议平台最多 300 字。');
  return { date, time, note: note.trim(), ...(mode ? { mode } : {}), ...(place?.trim() ? { place:place.trim() } : {}) };
}

function interviewRounds(input, existing) {
  const previous = existing?.rounds ?? [];
  if (input.rounds === undefined) {
    const current = normalizeRound({ ...previous.at(-1), ...input });
    return [...previous.slice(0,-1), current];
  }
  const rounds = input.rounds;
  if (!Array.isArray(rounds) || !rounds.length || rounds.length < previous.length || rounds.length > (previous.length ? previous.length + 1 : 5)) {
    throw new InterviewError('请逐轮添加面试，保留已有轮次。');
  }
  return rounds.map(normalizeRound);
}

export function saveInterview(db, input, record, { migratePreference = false } = {}) {
  return transaction(db, () => {
    const entries = readInterviews(db);
    const selected = Array.isArray(record) ? record : record ? [record] : [];
    const primary = selected[0];
    const existing = input.id ? entries.find(entry => entry.id === input.id) : null;
    if (input.id && (!existing || existing.version !== input.version)) {
      throw new InterviewError('面试记录已更新，请刷新后重试。', 409);
    }
    const targets = new Set(interviewTargets(existing));
    const pinned = targets.size > 0;
    for (const source of selected) {
      const target = interviewTarget(source);
      const owner = entries.find(entry => interviewTargets(entry).includes(target) || entry.id === source.interview?.id);
      if (owner && owner !== existing) throw new InterviewError('这条投递已关联其他面试，请刷新后查看。',409);
      targets.add(target);
    }
    let company, status, rounds;
    try {
      company = requiredString((existing && (pinned || primary)) ? existing.company : primary?.company ?? input.company ?? existing?.company, '公司名称');
      status = choice(input.status, interviewStatuses, '面试状态');
      rounds = interviewRounds(input, existing);
    } catch (error) { throw new InterviewError(error.message); }
    const title = ((pinned || primary) && existing?.title ? existing.title : selected.find(r=>r.title)?.title ?? input.title ?? existing?.title) ?? '';
    if (company.length > 200 || typeof title !== 'string' || title.length > 200) {
      throw new InterviewError('公司名和岗位名最多各 200 字。');
    }
    const city = existing?.city || selected.find(r => r.city)?.city || null;
    const knownTitles = new Set([title,...selected.map(r=>r.title)].filter(Boolean).map(employerKey));
    if (knownTitles.size > 1 || selected.some(row => employerKey(row.company) !== employerKey(company)
        || (row.city && city && row.city !== city))) {
      throw new InterviewError('请选择同一公司、同一岗位和城市的投递。');
    }
    if (!pinned && entries.some(item => item !== existing && (!item.city || !city || city === item.city)
        && employerKey(item.company) === employerKey(company) && employerKey(item.title) === employerKey(title))) {
      throw new InterviewError('这家公司和岗位已有记录，请直接更新进展。其他岗位请填写岗位名称。', 409);
    }
    if (migratePreference) {
      const prefs = setting(db, 'preferences', {});
      const old = prefs.companies?.find(rule => rule.mode === 'blocked' && employerKey(rule.name) === employerKey(company));
      if (!old || existing) throw new InterviewError('找不到待转入的公司设置。', 409);
      prefs.companies = prefs.companies.filter(rule => employerKey(rule.name) !== employerKey(company));
      saveSetting(db, 'preferences', prefs);
    }
    const at = new Date().toISOString();
    const history = [...(existing?.history ?? [])];
    const nextRound = existing && rounds.length > existing.rounds.length;
    if (nextRound && existing.status !== 'passed') {
      history.push({ status: 'passed', at, round: existing.rounds.length });
    }
    if (nextRound || status !== existing?.status) history.push({ status, at, round: rounds.length });
    const entry = {
      id: existing?.id ?? randomUUID(), version: (existing?.version ?? 0) + 1, targets: [...targets], city,
      platform: existing?.platform ?? primary?.platform ?? null,
      company, title: title.trim(), status, rounds, updatedAt: at, history,
    };
    if (existing?.platformAppointments) {
      entry.platformAppointments = existing.platformAppointments;
      entry.sourceManaged = false;
    }
    if (existing?.chatAssessment) entry.chatAssessment = existing.chatAssessment;
    if (status === 'needs_review' && (migratePreference || existing?.skipPending)) entry.skipPending = true;
    saveSetting(db, 'interviews', [...entries.filter(item => item !== existing), entry]);
    return entry;
  });
}
