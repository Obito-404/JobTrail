import { publicJobUrl } from '../job-links.mjs';

// Restrict each reader to the application history view. Sidebars and
// recommended jobs on the very same pages must never count as applications.
export function readApplicationPage(spec) {
  const here=new URL(location.href);
  const body=document.body.innerText;
  const visible=n=>n?.getClientRects().length>0;
  const all=s=>[...document.querySelectorAll(s)].filter(visible);
  const selected=s=>all(s)[0]?.innerText.trim();
  let entries,filter,total;
  if (spec.id==='51job' && here.origin==='https://i.51job.com' && here.pathname==='/userset/my_apply.php') {
    filter=selected('.myStates a.on') || '我的申请';
    entries=all('.apox .e a.zhn[href*="jobs.51job.com/"]').filter(a=>/\/\d+\.html$/.test(a.pathname)
      && /申请于/.test(a.parentElement?.parentElement?.innerText));
  } else if (spec.id==='boss' && here.origin==='https://www.zhipin.com'
      && here.pathname==='/web/geek/recommend' && here.searchParams.get('tab')==='2') {
    filter='已投递';
    total=body.match(/累计投递简历数量\s*(\d+)/)?.[1];
    if (!total && !/暂无投递|没有投递/.test(body)) return null;
    entries=all('.item-content a[href*="/job_detail/"]');
  } else if (spec.id==='liepin' && here.origin==='https://c.liepin.com' && here.pathname==='/job/record/apply') {
    filter=selected('li[class*="tag-item"][class*="selected"]');
    total=body.match(/我的投递\s*(\d+)/)?.[1];
    entries=all('.jobDetailBox a[href]');
  } else if (spec.id==='zhaopin' && here.origin==='https://i.zhaopin.com' && here.pathname==='/schedule') {
    filter=all('.on > a').map(n=>n.innerText.trim()).find(t=>/^(投递成功|被查看|邀面试|有意向|不合适)/.test(t));
    if (filter?.startsWith('邀面试')) filter='邀面试';
    entries=all('.ji-item a.ji-item-info-jobName');
  }
  if (!entries || !filter) return null;
  const rows=entries.map(a=>{
    const parent=a.closest('.jobCardPcContainer, .ji-item, .item-content') ?? a.parentElement.parentElement;
    const lines=parent.innerText.split('\n').map(t=>t.trim());
    const status=lines.find(t=>/^(成功投递|被HR查看|已投递|有意向|已查看|面试邀约|不合适|被查看)$/.test(t))
      || (spec.id==='51job' && filter==='全部' ? '已申请' : filter);
    const dateLabel=lines.join(' ').match(/(?:申请于\s*)?(\d{4}-\d\d-\d\d(?:\s+\d\d:\d\d(?::\d\d)?)?)/)?.[1];
    const title=(a.querySelector('.job-name-text,.jobTitleBox .ellipsis-1') ?? a).innerText.trim().split('\n')[0];
    const company=parent.querySelector('.ji-item-info-companyName,.info-company-name-row-2,.companyName,.company-name,a.gs,a[href*="/gongsi/"]')?.innerText.trim();
    return {href:a.href,status,dateLabel,title,company};
  });
  return {filter,total:total==null?null:Number(total),rows,
    empty:!rows.length && /暂无投递记录|没有记录|暂无申请|暂无投递|没有投递|暂无相关记录/.test(body)};
}

export function applicationPage(platform,data) {
  if (!data) return null;
  const rows=[];
  for (const {href,...fields} of data.rows) {
    let url=publicJobUrl(href,platform);
    // A legacy progress link is evidence of an ID only. Never navigate to HTTP.
    if (!url && platform==='zhaopin') {
      const legacy=/^https?:\/\/jobs\.zhaopin\.com\/(CC[A-Za-z0-9_-]+)\.html?(?:[?#].*)?$/.exec(href);
      if (legacy) url='https://www.zhaopin.com/jobdetail/'+legacy[1]+'.htm';
    }
    if (!url) continue;
    const jobId=new URL(url).pathname.split('/').pop().split('.')[0];
    rows.push({...fields,jobId,jobUrl:url});
  }
  return {...data,rows,observed:data.rows.length,unrecognized:data.rows.length-rows.length};
}

// Import candidates only. Never turn a chat, view, or unresolved operation
// into a formal application. Callers review before using history-save.
export function missingApplications(platform,account,view) {
  const result=new Map();
  for (const row of view.rows) {
    if (row.local!=='unrecorded' || !row.company || !row.title) continue;
    const confirmed=platform==='zhaopin' && view.filter==='投递成功' && row.status==='成功投递'
      || platform==='boss' && view.filter==='已投递' && row.status==='已投递'
      || platform==='51job' && view.filter==='全部' && row.status==='已申请' && row.dateLabel
      || platform==='liepin' && row.status==='已投递';
    if (!confirmed) continue;
    const {jobId,jobUrl,title,company,dateLabel}=row;
    const eventDate=dateLabel?.slice(0,10);
    const sourceUrl={'51job':'https://i.51job.com/userset/my_apply.php',boss:'https://www.zhipin.com/web/geek/recommend?tab=2',
      zhaopin:'https://i.zhaopin.com/schedule',liepin:'https://c.liepin.com/job/record/apply'}[platform];
    result.set(jobId,{platform,account,kind:'apply',jobId,jobUrl,title,company,sourceUrl,
      evidence:[view.filter,row.status,dateLabel].filter(Boolean).join(' '),eventDate,dateLabel});
  }
  return [...result.values()];
}
