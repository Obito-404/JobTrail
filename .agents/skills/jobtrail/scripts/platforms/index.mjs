import job51 from './51job.mjs';
import boss, { readBossMessage } from './boss.mjs';
import liepin from './liepin.mjs';
import zhaopin from './zhaopin.mjs';
import { platforms, loginStatus } from '../platforms.mjs';
import { collectDetail } from '../detail-page.mjs';
import { collectCards } from './listings.mjs';
import { applicationPage, readApplicationPage } from './applications.mjs';
import { readVisibleChat } from './chat.mjs';
import { readBossInterviewPage } from '../boss-interviews.mjs';
import { visibleBossChat } from '../boss-chat.mjs';
export { normalizeCards,readCards } from './listings.mjs';

const sites = { '51job':job51, boss, liepin, zhaopin };

export function adapter(id) {
  if (!Object.hasOwn(sites,id)) throw new Error('未支持的平台');
  const spec = { ...platforms[id], ...sites[id], id };
  return {
    spec,
    identity: page=>page.evaluate(readIdentity,spec),
    applications: async page=>applicationPage(id,await page.evaluate(readApplicationPage,spec)),
    login: page => page.evaluate(loginStatus,spec),
    listings: (page,options) => collectCards(page,spec,options),
    detail: (page,row) => collectDetail(page,{...row,platform:id}),
    conversations: page => page.evaluate(readConversations,spec),
    visibleChat: id==='boss' ? visibleBossChat : page=>page.evaluate(readVisibleChat,spec),
    latestMessage: id === 'boss'
      ? (page, allowRoleOnly=false) => page.evaluate(readBossMessage,allowRoleOnly)
      : async page => {
        const anchor=await page.evaluate(readThreadMessage,spec);
        if (anchor || !['liepin','zhaopin'].includes(id)) return anchor;
        const chat=await page.evaluate(readVisibleChat,spec);
        return chat?.latest?.direction ? {direction:chat.latest.direction,readOnly:true,id:null,threadId:null} : null;
      },
    interviews: spec.interviews ? page => page.evaluate(readBossInterviewPage) : null,
    controls: page => page.evaluate(readControls,spec),
  };
}

export function readIdentity(spec) {
  if (location.hostname!==spec.domain && !location.hostname.endsWith('.'+spec.domain)) return null;
  const labels=new Set([...document.querySelectorAll(spec.identity)]
    .filter(n=>n.getClientRects().length).map(n=>n.innerText?.trim()).filter(Boolean));
  return labels.size===1 ? [...labels][0] : null;
}

export function readConversations(spec) {
  if (!location.hostname.endsWith('.'+spec.domain) && location.hostname!==spec.domain) return null;
  if (spec.id==='boss' && document.querySelector('.label-list li.selected')?.innerText.trim()!=='全部') return null;
  const entries = [...document.querySelectorAll(spec.threads)].filter(el=>el.getClientRects().length);
  if (!entries.length) {
    if (spec.id==='51job' && location.hostname==='jobs.51job.com') {
      const entry=document.querySelector('.initiator .butbox');
      if (entry?.getClientRects().length && /直接跟HR沟通/i.test(entry.innerText) && /微信扫一扫/.test(entry.innerText)) {
        return {rows:[],unread:null,channel:'wechat',manual:true,reason:'微信扫码联系招聘方，未读取站内消息'};
      }
    }
    return null;
  }
  const rows = entries.map(el=>{
    const label = el.innerText?.trim();
    const selector = spec.id==='liepin' ? 'sup,[class*="unread"],[class*="red-dot"],[class*="red-point"],.ant-im-badge-count'
      : '[class*="unread"],[class*="badge"],[class*="red-dot"],[class*="red-point"]';
    return { label, unread:[...el.querySelectorAll(selector)].some(b=>b.getClientRects().length && b.innerText?.trim()!=='0') };
  });
  const counter = spec.id==='liepin' ? '.im-ui-basic-entry-unread-count'
    : spec.id==='zhaopin' ? '.im-message-entry__badge' : '.nav-chat-num';
  const count = document.querySelector(counter)?.textContent?.trim();
  if (rows.some(row=>!row.label)) return null;
  const unread=rows.some(row=>row.unread) || Boolean(count && count!=='0');
  return { rows, unread:!unread && spec.id==='boss' && !count ? null : unread };
}

export function readControls(spec) {
  const allowed = new Set([...spec.apply,...(spec.selectedApply ?? []),...(spec.greet ?? []),...(spec.conversationControls ?? []),'继续沟通','沟通中','已投递','已申请','发送']);
  if (!location.hostname.endsWith('.'+spec.domain) && location.hostname!==spec.domain) return [];
  const selector='a,button,[role=button],.apply-btn-new,.btn-startchat,.btn-send,.im-ui-basic-send-btn,.im-send__button';
  return [...document.querySelectorAll(selector)]
    .filter(n=>n.getClientRects().length && !n.disabled && n.getAttribute('aria-disabled')!=='true'
      && allowed.has(n.innerText?.trim()) && ![...n.querySelectorAll(selector)].some(child=>
        child.getClientRects().length && child.innerText.trim()===n.innerText.trim()))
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
