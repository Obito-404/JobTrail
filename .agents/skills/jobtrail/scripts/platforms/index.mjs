import job51 from './51job.mjs';
import boss, { readBossMessage } from './boss.mjs';
import liepin from './liepin.mjs';
import zhaopin from './zhaopin.mjs';
import { platforms, loginStatus } from '../platforms.mjs';
import { collectDetail } from '../detail-page.mjs';
import { publicJobUrl } from '../job-links.mjs';
import { readBossInterviewPage } from '../boss-interviews.mjs';

const sites = { '51job':job51, boss, liepin, zhaopin };

export function adapter(id) {
  if (!Object.hasOwn(sites,id)) throw new Error('未支持的平台');
  const spec = { ...platforms[id], ...sites[id], id };
  return {
    spec,
    login: page => page.evaluate(loginStatus,spec),
    async listings(page) {
      const rows = await page.evaluate(readCards,spec);
      return normalizeCards(id, rows);
    },
    detail: (page,row) => collectDetail(page,{...row,platform:id}),
    conversations: page => page.evaluate(readConversations,spec),
    latestMessage: id === 'boss'
      ? (page, allowRoleOnly=false) => page.evaluate(readBossMessage,allowRoleOnly)
      : page => page.evaluate(readThreadMessage,spec),
    interviews: spec.interviews ? page => page.evaluate(readBossInterviewPage) : null,
    controls: page => page.evaluate(readControls,spec),
  };
}

export function normalizeCards(platform, rows) {
  const jobs = [];
  for (const row of rows) {
    const url = publicJobUrl(row.url,platform);
    if (!url || !row.company || !row.title) continue;
    const id = new URL(url).pathname.split('/').pop().split('.')[0];
    const item = { platform,id,url,title:row.title,company:row.company };
    if (row.salaryLabel) item.salaryLabel=row.salaryLabel;
    if (row.location) item.location=row.location;
    jobs.push(item);
  }
  return { jobs, unrecognized:rows.length-jobs.length };
}

// These callbacks are serialized by ego-browser. They must have no module dependencies.
export function readCards(spec) {
  if (!location.hostname.endsWith('.'+spec.domain) && location.hostname!==spec.domain) return [];
  const cards = [...document.querySelectorAll(spec.card)].filter(el=>el.getClientRects().length && !el.parentElement.closest(spec.card));
  return cards.map(card=>{
    const text = s => card.querySelector(s)?.innerText?.trim();
    return { title:text(spec.title),company:text(spec.company),salaryLabel:text(spec.salary),location:text(spec.area),
      url:(card.matches('a[href]') ? card : card.querySelector('a[href*="/job"],a[href*="/a/"],a[href*=".html"]'))?.href };
  });
}

export function readConversations(spec) {
  if (!location.hostname.endsWith('.'+spec.domain) && location.hostname!==spec.domain) return null;
  if (spec.id==='boss' && document.querySelector('.label-list li.selected')?.innerText.trim()!=='全部') return null;
  const entries = [...document.querySelectorAll(spec.threads)].filter(el=>el.getClientRects().length);
  if (!entries.length) return null;
  const rows = entries.map(el=>{
    const label = el.innerText?.trim();
    const badge = el.querySelector('[class*="unread"],[class*="badge"],[class*="red-dot"],[class*="red-point"]');
    return { label, unread:Boolean(badge?.getClientRects().length) };
  });
  const count = document.querySelector('.nav-chat-num')?.innerText?.trim();
  if (rows.some(row=>!row.label) || (spec.id==='boss' && !count)) return null;
  return { rows, unread:rows.some(row=>row.unread) || Boolean(count && count!=='0') };
}

export function readControls(spec) {
  const allowed = new Set([...spec.apply,...(spec.greet ?? []),'继续沟通','已投递','已申请','发送']);
  if (!location.hostname.endsWith('.'+spec.domain) && location.hostname!==spec.domain) return [];
  return [...document.querySelectorAll('a,button,[role=button],.apply-btn-new,.btn-startchat,.btn-send')]
    .filter(n=>n.getClientRects().length && !n.disabled && allowed.has(n.innerText?.trim()))
    .map(n=>n.innerText.trim());
}

// Only accept explicit conversation and message metadata. Unknown layouts
// cannot establish whether a new reply arrived while we waited.
export function readThreadMessage(spec) {
  if (!location.hostname.endsWith('.' + spec.domain)) return null;
  const visible = el => el.getClientRects().length > 0;
  const selected = [...document.querySelectorAll('[data-thread-id].selected,[aria-current=true][data-thread-id]')].filter(visible);
  if (selected.length !== 1) return null;
  const threadId = selected[0].getAttribute('data-thread-id');
  const panes = [...document.querySelectorAll('.chat-conversation,.message-list,.chat-messages,[role=log]')]
    .filter(el => visible(el) && el.closest('[data-thread-id]')?.getAttribute('data-thread-id') === threadId);
  const roots = panes.filter(el => !panes.some(other => other !== el && other.contains(el)));
  if (!threadId || roots.length !== 1) return null;
  const nodes = roots[0].querySelectorAll('[data-message-id],[data-mid],.message-item,[data-direction]');
  const last = [...nodes].filter(el => !el.matches('[data-direction=system],.item-system,.system-message')).at(-1);
  if (!last || !visible(last)) return null;
  const id = last.getAttribute('data-message-id') || last.getAttribute('data-mid');
  const direction = last.getAttribute('data-direction');
  return id && ['incoming','outgoing'].includes(direction) ? { threadId, id, direction } : null;
}
