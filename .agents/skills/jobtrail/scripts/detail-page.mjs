import { publicJobUrl } from './job-links.mjs';
import { readPlatformWorkplaces, workplacePatch } from './workplace-page.mjs';
import { inferWorkSchedule } from './work-schedule.mjs';
import { monthlyFloor } from './salary.mjs';
export { monthlyFloor } from './salary.mjs';

// These callbacks run inside an already open ego-browser page. Never click or send.
export function detailReady() {
  return Boolean(/滑动验证|安全验证|访问受限|人机验证|身份验证|请登录/.test(document.title)
    || /\/(?:security-check|captcha(?:page)?|login)(?:[_./-]|$)/i.test(location.pathname)
    || location.hostname === 'safe.liepin.com'
    || document.querySelector('.job-sec-text, .paragraph dd, .describtion-card__detail-content')
    || window.__NUXT__?.data?.some?.(item => item?.jobInfo?.detailJobInfo?.jobId)
    || /职位(?:已关闭|已下线|已过期|已下架|不存在)/.test(document.body?.innerText.slice(0, 240)));
}

export function readDetail(expectedUrl) {
  const url = new URL(expectedUrl);
  const text = selector => document.querySelector(selector)?.innerText?.trim();
  const link = selector => document.querySelector(selector)?.href?.split(/[?#]/)[0];
  const sizeLine = value => /^\d+(?:人?[-–—~至]\d+)?人(?:以上|以下)?$/.test(value?.normalize('NFKC').replace(/\s/g,''));
  const scheduleLabels = value => value?.split('\n').map(line => line.trim()).filter(line =>
    /^(?:(?:作息|工作时间|上班时间|工作制度|工作制|休息安排)\s*[:：].{1,120}|(?:周末)?双休|周末休息|单休|大小周|轮休|五天半|5\.5\s*天|五天工作制|[五5]\s*天\s*[八8]\s*小时(?:工作制)?)$/.test(line)).join('\n');
  const scheduleTags = values => scheduleLabels(values.filter(value => typeof value === 'string').join('\n').replace(/[、，,；;]/g,'\n'));
  const header = document.body?.innerText.slice(0, 370) || '';
  if (/滑动验证|安全验证|访问受限|人机验证|身份验证|访问异常/.test(document.title)
    || /\/(?:security-check|captcha(?:page)?)(?:[_./-]|$)/i.test(location.pathname)
    || location.hostname === 'safe.liepin.com') return { status: 'verification' };
  if (/\/(?:login|signin)(?:[./]|$)/i.test(location.pathname) || /请登录|登录后查看职位/.test(document.title)) return { status: 'login' };
  if (location.origin !== url.origin || location.pathname !== url.pathname) {
    return { status: 'redirected', actual:location.origin+location.pathname };
  }
  let detail;
  if (url.hostname === 'jobs.51job.com') {
    const data = window.__NUXT__?.data?.map(row => row?.jobInfo?.detailJobInfo)
      .find(item => item && url.pathname.endsWith('/' + item.jobId + '.html'));
    if (data) detail = {
      title: data.jobName, company: data.companyName, description: data.jobDescribe,
      location: data.jobAreaLevelDetail?.cityString, address: data.address, degree: data.degreeString,
      salaryLabel: data.provideSalaryString, industry: data.industryType1String,
      companyType: data.companyTypeString, size: data.companySizeString,
      workScheduleEvidence: scheduleTags([data.welfare, ...(Array.isArray(data.jobWelfareAllDataList) ? data.jobWelfareAllDataList : [])]),
      companyUrl: link('.com_name'), control: text('.apply-btn-new'),
    };
  } else if (url.hostname === 'www.zhipin.com') {
    detail = {
      title: text('h1'), company: text('.sider-company .company-info'), salaryLabel: text('.salary'),
      location: text('.text-city'), address: text('.job-location .location-address') || text('.job-location .location-select'),
      description: text('.job-detail .job-sec-text'), degree: text('.text-degree'),
      workScheduleEvidence: [scheduleLabels(text('.job-detail')),scheduleTags([...document.querySelector('.job-tags')?.children ?? []].map(tag=>tag.innerText))].filter(Boolean).join('\n'),
      companyUrl: link('.sider-company a[href*="/gongsi/"]'),
      size: text('.sider-company')?.split('\n').find(sizeLine),
      control: [text('.job-op'), text('.job-status')].filter(Boolean).join('\n'),
    };
  } else if (url.hostname === 'www.liepin.com') {
    const fields = Object.fromEntries([...document.querySelectorAll('.label-box .label')].map(label =>
      [label.innerText.replace(/[：:\s]/g, ''), label.nextElementSibling?.innerText?.trim()]));
    const properties = text('.job-properties')?.split(/\s+/) ?? [];
    detail = {
      title: text('.job-title'), company: text('.company-card .name') || text('.title-box a[href*="/company/"]')?.replace(/^·\s*/, ''),
      salaryLabel: text('.salary'), location: properties[0]?.split('-')[0], address: fields['职位地址'],
      degree: properties.find(item => /本科|大专|硕士|博士|学历不限|高中/.test(item)),
      description: text('.paragraph dd'), industry: fields['企业行业'], size: fields['人数规模'],
      workScheduleEvidence: ['作息','工作时间','工作制度','工作制','休息安排'].filter(label => fields[label])
        .map(label => `${label}：${fields[label]}`).join('\n'),
      companyUrl: link('.title-box a[href*="/company/"]'),
      control: [text('.job-apply-operate'),text('.btn-main'),text('.btn-chat')].filter(Boolean).join(' '),
    };
  } else if (url.hostname === 'www.zhaopin.com') {
    const data = window.__INITIAL_STATE__?.jobDetail?.detailedPosition;
    if (data && ['.htm','.html'].some(ext=>url.pathname === '/jobdetail/' + data.positionNumber + ext)) detail = {
      title: data.positionName, company: data.companyName, salaryLabel: text('.summary-planes__salary'),
      location: data.positionWorkCity, address: data.workAddress, degree: data.education,
      description: text('.describtion-card__detail-content'),
      size: [...document.querySelectorAll('.join-company-info__value,.company-summary__text,.job-join-company__value')]
        .map(n=>n.innerText?.trim()).find(sizeLine),
      workScheduleEvidence: scheduleTags([...(Array.isArray(data.welfareTags)?data.welfareTags:[]),data.positionHighlight]),
    };
  }
  const closed = (detail?.control || header).match(/(?:该|本)?(?:职位|岗位)(?:已关闭|已下线|已下架|已过期|已结束|不存在|已停止招聘)/)?.[0];
  const active = (detail?.control || header).match(/招聘中|立即投递|立即申请|立即沟通|立即聊|继续聊|聊一聊|沟通中|继续沟通|立即应聘/)?.[0];
  return { status: closed ? 'closed' : detail?.description ? 'found' : 'unavailable',
    evidence: closed || active, detail };
}

const clean = value => typeof value === 'string' ? value.trim() : '';
const identity = value => clean(value).normalize('NFKC').replace(/\s+/g, '').toLowerCase();
export const placeholderCompany = value => /^(?:待核实公司|公司待核实)$/.test(clean(value));

export function detailPatch(row, result, points = []) {
  const url = publicJobUrl(row.url, row.platform, row.id);
  if (!url || !['found', 'closed'].includes(result.status)) return null;
  const data = result.detail || {};
  const title = clean(data.title) || row.title;
  const company = clean(data.company) || row.company;
  if (!company || !title || (row.company && !placeholderCompany(row.company) && identity(company) !== identity(row.company))) return null;
  if (result.status !== 'closed' && placeholderCompany(company)) return null;
  const patch = { platform: row.platform, id: row.id, url, company: row.company && !placeholderCompany(row.company) ? row.company : company, title };
  if (result.evidence) patch.availability = {
    status: result.status === 'closed' ? 'closed' : 'open',
    evidence: result.evidence, checkedAt: new Date().toISOString(),
  };
  if (!clean(data.description) && result.status !== 'closed') return null;
  for (const key of ['description', 'location', 'salaryLabel', 'address', 'industry', 'companyType']) {
    if (clean(data[key])) patch[key] = clean(data[key]);
  }
  const schedule = inferWorkSchedule([clean(data.workScheduleEvidence), patch.description].filter(Boolean).join('\n'));
  if (schedule) {
    patch.workSchedule = schedule.schedule;
    patch.workScheduleEvidence = schedule.evidence;
  }
  if (patch.salaryLabel) patch.monthlyMinCny = monthlyFloor(patch.salaryLabel);
  const degree = clean(data.degree);
  if (degree) {
    const levels = { 不限: 'any', 初中: 'middle_school', 高中: 'high_school', 中专: 'high_school',
      大专: 'associate', 专科: 'associate', 本科: 'bachelor', 硕士: 'master', 博士: 'doctorate' };
    const match = Object.keys(levels).find(key => degree.includes(key));
    patch.education = { label: degree, minimum: levels[match] ?? null };
  }
  const sizeText = clean(data.size).normalize('NFKC').replace(/\s/g,'');
  const size = /^(\d+)人?[-–—~至](\d+)人/.exec(sizeText);
  if (size && +size[2] >= +size[1]) patch.companySize = { minEmployees: +size[1], maxEmployees: +size[2] };
  const openSize = /^(\d+)人(以上|以下)$/.exec(sizeText);
  if (openSize) patch.companySize = openSize[2]==='以上'
    ? { minEmployees:+openSize[1], maxEmployees:null } : { minEmployees:1, maxEmployees:+openSize[1] };
  const exactSize = /^(\d+)人$/.exec(sizeText);
  if (exactSize) patch.companySize = { minEmployees:+exactSize[1], maxEmployees:+exactSize[1] };
  if (data.companyUrl?.startsWith(new URL(url).origin + '/')) {
    patch.companyProfile = { url: data.companyUrl, sourceUrls: [url] };
  }
  if (patch.description) patch.detailCheckedAt = new Date().toISOString();
  if (points.length && row.platform === 'boss') {
    const marked = [...new Set(points.map(p => p.address).filter(Boolean))];
    if (marked.length) patch.address = marked;
  }
  return { ...patch, ...workplacePatch(patch, points) };
}

export async function collectDetail(page, row) {
  let url = publicJobUrl(row.url, row.platform, row.id);
  if (!url || !row.id || !row.platform) return { status: 'invalid-link' };
  await page.goto(url, { timeout: 15000 });
  await page.waitForFunction(detailReady, undefined, { timeout: 5000 }).catch(error => {
    if (!/timeout|timed out/i.test(error.message)) throw error;
  });
  let result = await page.evaluate(readDetail, url);
  // 51job may replace /all/ with a city slug. Do not accept another listing.
  if (row.platform==='51job' && result.status==='redirected' && publicJobUrl(result.actual,row.platform,row.id)) {
    url=publicJobUrl(result.actual,row.platform,row.id);
    row={...row,url};
    result=await page.evaluate(readDetail,url);
  }
  if (!['found', 'closed'].includes(result.status)) return { status: result.status };
  const workplace = await page.evaluate(readPlatformWorkplaces, url);
  if (['verification', 'redirected'].includes(workplace.status)) return { status: workplace.status };
  const patch = detailPatch(row, result, workplace.points);
  return patch ? { status: result.status, patch } : { status: 'review' };
}
