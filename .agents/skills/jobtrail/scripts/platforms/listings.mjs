import { publicJobUrl } from '../job-links.mjs';

// Executed in the browser. Read attributes of the rendered card only, never
// the first arbitrary .html link (often the employer rather than the job).
export function readCards(spec) {
  if (location.hostname!==spec.domain && !location.hostname.endsWith('.'+spec.domain)) return [];
  const cards = [...document.querySelectorAll(spec.card)]
    .filter(el=>el.getClientRects().length && !el.parentElement.closest(spec.card));
  const parse = (node,key) => {
    const raw = node?.getAttribute(key);
    if (!raw) return {};
    try { return JSON.parse(raw.startsWith('{') ? raw : decodeURIComponent(raw)) ?? {}; }
    catch { return {}; }
  };
  return cards.map((card,index)=>{
    const text = selector => card.querySelector(selector)?.innerText?.trim();
    let link = card.matches('a[href]') ? card : card.querySelector(
      'a[href*="/job_detail/"],a[href*="/jobdetail/"],a[href*="/job/"],a[href*="/a/"],a[href*="/lptjob/"],a[href*="jobs.51job.com/"]');
    if (spec.id==='51job' && link && !/\/\d+\.html$/i.test(link.pathname)) link=null;
    const row = { title:text(spec.title), company:text(spec.company),
      salaryLabel:text(spec.salary), location:text(spec.area), url:link?.href };
    if (spec.id==='51job') {
      const source = card.hasAttribute('sensorsdata') ? card : card.querySelector('.joblist-item-job[sensorsdata]');
      row.cardId = parse(source,'sensorsdata').jobId;
    }
    if (spec.id==='boss') {
      const title = card.querySelector(spec.title);
      if (title) {
        const label = title.cloneNode(true);
        for (const n of label.querySelectorAll(spec.salary)) n.remove();
        row.title = label.textContent.trim().split('\n')[0].trim();
      }
    }
    if (spec.id==='liepin' && card.hasAttribute('data-tlg-ext')) {
      const data = parse(card,'data-tlg-ext');
      row.cardId = data.jobId;
      row.kind = data.jobKind;
      // Build identifiers from the two titled fields, not hashed CSS names.
      const [title,company] = card.querySelectorAll('span[title]');
      const lines = card.innerText.split('\n').map(v=>v.trim()).filter(Boolean);
      row.title ||= title?.title?.trim();
      row.company ||= company?.title?.trim();
      if (!row.salaryLabel && /^(?:[0-9].*(?:万|千|元|[kK])|面议)/.test(lines[1])) row.salaryLabel=lines[1];
      if (!row.location && lines.at(-2)===row.company) row.location=lines.at(-1);
    }
    if (spec.id==='zhaopin' && card.matches('.job-list-panel .job-card') && !row.url) {
      row.splitIndex=index;
      if (card.classList.contains('job-card--active')) row.active=true;
    }
    return row;
  });
}

function cardUrl(platform,row) {
  const href = publicJobUrl(row.url,platform);
  const id=String(row.cardId ?? '');
  if (platform==='51job' && /^\d+$/.test(id)) {
    if (row.url && !publicJobUrl(row.url,platform,id)) return null;
    return href ?? 'https://jobs.51job.com/all/'+id+'.html';
  }
  if (platform==='liepin' && /^\d{8}$/.test(id)) {
    // The two public namespaces overlap. Never infer the kind from the title.
    const kind=String(row.kind);
    const path=kind==='1' ? '/a/'+id+'.shtml' : kind==='2' ? '/job/19'+id+'.shtml' : null;
    if (path && href && new URL(href).pathname!==path) return null;
    if (path && !row.url) return 'https://www.liepin.com'+path;
  }
  return href;
}

export function normalizeCards(platform,rows) {
  const jobs = [];
  for (const row of rows) {
    const url = cardUrl(platform,row);
    if (!url || !row.company || !row.title) continue;
    const id = new URL(url).pathname.split('/').pop().split('.')[0];
    const item = { platform,id,url,title:row.title,company:row.company };
    // A private-use font is not a numeric salary. Let the detail page supply it.
    if (row.salaryLabel && !/[\uE000-\uF8FF]/.test(row.salaryLabel)) item.salaryLabel=row.salaryLabel;
    if (row.location) item.location=row.location;
    jobs.push(item);
  }
  return { jobs, unrecognized:rows.length-jobs.length };
}

// The right pane and the selected card update at different times. A changed
// link alone cannot establish which employer it belongs to.
function selectedJob({title,company,splitIndex,previous}) {
  const card=document.querySelectorAll('.job-list-panel .job-card')[splitIndex];
  if (!card?.classList.contains('job-card--active') ||
      card.querySelector('.job-card__title-main')?.innerText.trim()!==title ||
      card.querySelector('.job-card__company')?.innerText.trim()!==company) return null;
  const links=[...document.querySelectorAll('a.job-detail-view-more[href]')].filter(n=>n.getClientRects().length);
  const link=links.length===1 && links[0];
  if (!link || link.pathname===previous) return null;
  const panel=link.closest('.job-split-layout__right');
  const compact=s=>s?.replace(/\s/g,'');
  const body=compact(panel?.innerText);
  return body?.includes(compact(title)) && body.includes(compact(company)) ? link.href : null;
}

export async function collectCards(page,spec,{beforeSelect,limit=Infinity}={}) {
  const rows=await page.evaluate(readCards,spec);
  if (!rows.length) {
    const empty=await page.evaluate(()=>/暂时没有合适的职位|暂无相关职位|没有找到相关职位|未找到符合条件的职位/.test(document.body.innerText));
    return { jobs:[],unrecognized:0,warning:empty ? null : '无法识别职位列表，请核对页面或加载状态' };
  }
  const split=rows.filter(r=>r.splitIndex!=null && r.title && r.company);
  // Resolve the currently selected card first. Never attach one pane URL to a whole list.
  split.sort((a,b)=>Number(!!b.active)-Number(!!a.active));
  let steps=0;
  const seen=new Set();
  for (const row of split) {
    if (!row.active) {
      if (!beforeSelect || steps>=limit) break;
      const snapshot=await page.snapshot({scope:'full_page'});
      const old=await page.evaluate(()=>document.querySelector('a.job-detail-view-more')?.pathname);
      if (!old || !snapshot.includes(row.title)) continue;
      row.previous=old;
      await beforeSelect();
      steps++;
      await page.click('loc=css:.job-list-panel .job-card .job-card__title-main >> nth='+row.splitIndex);
    }
    const ready=await page.waitForFunction(selectedJob,row,{timeout:3500}).catch(error=>{
      if (!/timeout|timed out/i.test(error.message)) throw error;
      return false;
    });
    if (!ready) break;
    const url=publicJobUrl(await page.evaluate(selectedJob,row),spec.id);
    if (!url || seen.has(url)) break;
    seen.add(url);
    row.url=url;
  }
  const result=normalizeCards(spec.id,rows);
  if (result.unrecognized) result.warning='部分职位未核实原文链接或关键字段，请检查未识别数量';
  return result;
}
