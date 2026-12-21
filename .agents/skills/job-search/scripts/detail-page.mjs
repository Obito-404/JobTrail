import { publicJobUrl } from './job-links.mjs';
import { readPlatformWorkplaces, workplacePatch } from './workplace-page.mjs';

// These callbacks run inside an already open ego-browser page. Never click or send.
export function detailReady() {
  return Boolean(/滑动验证|安全验证|访问受限|人机验证|身份验证|请登录/.test(document.title)
    || /\/(?:security-check|captcha|login)(?:\/|$)/i.test(location.pathname)
    || document.querySelector('.job-sec-text, .paragraph dd, .describtion-card__detail-content')
    || window.__NUXT__?.data?.some?.(item => item?.jobInfo?.detailJobInfo?.jobId)
    || /职位(?:已关闭|已下线|已过期|已下架|不存在)/.test(document.body?.innerText.slice(0, 240)));
}

export function readDetail(expectedUrl) {
  const url = new URL(expectedUrl);
  const text = selector => document.querySelector(selector)?.innerText?.trim();
  const link = selector => document.querySelector(selector)?.href?.split(/[?#]/)[0];
  const header = document.body?.innerText.slice(0, 370) || '';
  if (/滑动验证|安全验证|访问受限|人机验证|身份验证|访问异常/.test(document.title)
    || /\/(?:security-check|captcha)(?:\/|$)/i.test(location.pathname)) return { status: 'verification' };
  if (/\/(?:login|signin)(?:[./]|$)/i.test(location.pathname) || /请登录|登录后查看职位/.test(document.title)) return { status: 'login' };
  if (location.origin !== url.origin || location.pathname !== url.pathname) return { status: 'redirected' };
  let detail;
  if (url.hostname === 'jobs.51job.com') {
    const data = window.__NUXT__?.data?.map(row => row?.jobInfo?.detailJobInfo)
      .find(item => item && url.pathname.endsWith('/' + item.jobId + '.html'));
    if (data) detail = {
      title: data.jobName, company: data.companyName, description: data.jobDescribe,
      location: data.jobAreaLevelDetail?.cityString, address: data.address, degree: data.degreeString,
      salaryLabel: data.provideSalaryString, industry: data.industryType1String,
      companyType: data.companyTypeString, size: data.companySizeString,
      companyUrl: link('.com_name'), control: text('.apply-btn-new'),
    };
  } else if (url.hostname === 'www.zhipin.com') {
    detail = {
      title: text('h1'), company: text('.sider-company .company-info'), salaryLabel: text('.salary'),
      location: text('.text-city'), address: text('.job-location .location-address') || text('.job-location .location-select'),
      description: text('.job-detail .job-sec-text'), degree: text('.text-degree'),
      companyUrl: link('.sider-company a[href*="/gongsi/"]'),
      size: text('.sider-company')?.split('\n').find(line => /^\d+[-\d]+人/.test(line.trim())),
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
      companyUrl: link('.title-box a[href*="/company/"]'), control: text('.job-apply-operate'),
    };
  } else if (url.hostname === 'www.zhaopin.com') {
    const data = window.__INITIAL_STATE__?.jobDetail?.detailedPosition;
    if (data && url.pathname === '/jobdetail/' + data.positionNumber + '.htm') detail = {
      title: data.positionName, company: data.companyName, salaryLabel: text('.summary-planes__salary'),
      location: data.positionWorkCity, address: data.workAddress, degree: data.education,
      description: text('.describtion-card__detail-content'),
    };
  }
  const closed = (detail?.control || header).match(/(?:该|本)?(?:职位|岗位)(?:已关闭|已下线|已下架|已过期|已结束|不存在|已停止招聘)/)?.[0];
  const active = (detail?.control || header).match(/招聘中|立即投递|立即申请|立即沟通|立即聊|继续聊|沟通中|继续沟通|立即应聘/)?.[0];
  return { status: closed ? 'closed' : detail?.description ? 'found' : 'unavailable',
    evidence: closed || active, detail };
}

const clean = value => typeof value === 'string' ? value.trim() : '';
const identity = value => clean(value).normalize('NFKC').replace(/\s+/g, '').toLowerCase();

export function monthlyFloor(label) {
  const text = clean(label).toLowerCase().replace(/\s+/g, '');
  if (/年薪|\/[年天日时次]|以下|以内|面议|年包|每天|每年|年$/.test(text)) return null;
  const match = /^(\d+(?:\.\d+)?)([k万千元]?)(?:[-~至–](\d+(?:\.\d+)?)([k万千元]?))?(?:·\d+薪|\/月|以上|起|$)/.exec(text);
  if (!match) return null;
  const unit = match[2] || match[4];
  if (!unit && (!match[3] || +match[1] < 1000)) return null;
  const value = +match[1] * (unit === '万' ? 10000 : /[k千]/.test(unit) ? 1000 : 1);
  return value > 0 ? Math.round(value) : null;
}

export function detailPatch(row, result, points = []) {
  const url = publicJobUrl(row.url, row.platform, row.id);
  if (!url || !['found', 'closed'].includes(result.status)) return null;
  const data = result.detail || {};
  const title = clean(data.title) || row.title;
  const company = clean(data.company) || row.company;
  if (!company || !title || (row.company && identity(company) !== identity(row.company))) return null;
  const patch = { platform: row.platform, id: row.id, url, company: row.company || company, title };
  if (result.evidence) patch.availability = {
    status: result.status === 'closed' ? 'closed' : 'open',
    evidence: result.evidence, checkedAt: new Date().toISOString(),
  };
  if (!clean(data.description) && result.status !== 'closed') return null;
  for (const key of ['description', 'location', 'salaryLabel', 'address', 'industry', 'companyType']) {
    if (clean(data[key])) patch[key] = clean(data[key]);
  }
  if (patch.salaryLabel) patch.monthlyMinCny = monthlyFloor(patch.salaryLabel);
  const degree = clean(data.degree);
  if (degree) {
    const levels = { 不限: 'any', 初中: 'middle_school', 高中: 'high_school', 中专: 'high_school',
      大专: 'associate', 专科: 'associate', 本科: 'bachelor', 硕士: 'master', 博士: 'doctorate' };
    const match = Object.keys(levels).find(key => degree.includes(key));
    patch.education = { label: degree, minimum: levels[match] ?? null };
  }
  const size = /^(\d+)\s*[-–]\s*(\d+)\s*人/.exec(clean(data.size));
  if (size && +size[2] >= +size[1]) patch.companySize = { minEmployees: +size[1], maxEmployees: +size[2] };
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
  const url = publicJobUrl(row.url, row.platform, row.id);
  if (!url || !row.id || !row.platform) return { status: 'invalid-link' };
  await page.goto(url, { timeout: 15000 });
  await page.waitForFunction(detailReady, undefined, { timeout: 5000 }).catch(error => {
    if (!/timeout|timed out/i.test(error.message)) throw error;
  });
  const result = await page.evaluate(readDetail, url);
  if (!['found', 'closed'].includes(result.status)) return { status: result.status };
  const workplace = await page.evaluate(readPlatformWorkplaces, url);
  if (['verification', 'redirected'].includes(workplace.status)) return { status: workplace.status };
  const patch = detailPatch(row, result, workplace.points);
  return patch ? { status: result.status, patch } : { status: 'review' };
}
