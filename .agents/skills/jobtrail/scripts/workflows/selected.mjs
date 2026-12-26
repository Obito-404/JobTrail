import { requiredString } from '../core.mjs';
import { publicJobUrl } from '../job-links.mjs';

// The assistant chooses visible elements on the reviewed page. Re-read them
// after pacing. A selector is never a substitute for a platform message ID.
function readSelection({ button, editor, peer, last, jobLink, scope, identity }) {
  const visible = selector => [...document.querySelectorAll(selector)].filter(n => n.getClientRects().length);
  const one = selector => {
    if (!selector) return null;
    const rows = visible(selector);
    return rows.length === 1 ? rows[0] : null;
  };
  const control = one(button);
  const input = one(editor);
  const bubble = last && visible(last).at(-1);
  const link = one(jobLink);
  const region = one(scope);
  const names = new Set(visible(identity).map(n=>n.innerText?.trim()).filter(Boolean));
  const within = node => !node || region?.contains(node);
  return {
    href:location.href,
    identity:names.size === 1 ? [...names][0] : null,
    ambiguousIdentity:names.size > 1,
    scoped:!!(region && control && [control, link, input].every(within)),
    handled:region && [...region.querySelectorAll('a,button,[role=button],.apply-btn-new,.btn-startchat')]
      .some(n=>n.getClientRects().length && ['已申请','已投递','继续沟通','继续聊','沟通中'].includes(n.innerText?.trim())),
    label:control && !control.disabled && control.getAttribute('aria-disabled') !== 'true'
      ? control.innerText?.trim() : null,
    text:(input?.value ?? input?.innerText)?.trim(),
    peer:one(peer)?.innerText?.trim(),
    last:bubble?.innerText?.trim(),
    jobLink:link?.href,
  };
}

async function readElements(page, {button, editor, peer, last, jobLink, scope}, {identity}) {
  const observed = await page.evaluate(readSelection,{button,editor,peer:peer?.selector,last:last?.selector,jobLink,scope,identity});
  if (scope && !observed.scoped) throw new Error('请在唯一的当前岗位区域内核对链接和指定按钮');
  if (jobLink && !observed.jobLink) throw new Error('无法核对指定的岗位链接');
  return observed;
}

function checkManual(manual, action) {
  if (!manual || typeof manual !== 'object' || manual.account !== action.account) {
    throw new Error('请提供本次手动核对的平台账号');
  }
  requiredString(manual.evidence, '手动核对的对象和操作依据');
  if (action.kind === 'message' ? manual.threadId !== action.target : manual.jobId !== (action.jobId ?? action.target)) {
    throw new Error('本次核对的岗位或会话与登记不符');
  }
}

function verifyPeer(manual, observation) {
  const text = requiredString(manual.peer?.text, '当前会话的联系人或岗位标题');
  if (text !== observation.peer) throw new Error('会话标题已变化或无法唯一核对');
}

function checkJob(href, link, platform, jobId) {
  const detail = publicJobUrl(href, platform);
  if ((!detail && !link) || (detail && !publicJobUrl(href,platform,jobId)) || (link && !publicJobUrl(link,platform,jobId))) {
    throw new Error('岗位链接与登记不一致');
  }
}

function clickTarget(label, controls, manual, observation) {
  if (manual.button != null) {
    if (observation.label !== label) throw new Error('请定位唯一可见且文字匹配的操作按钮');
    return 'loc=css:' + manual.button;
  }
  if (controls.filter(x => x === label).length !== 1) throw new Error('请核对操作按钮，重名时指定唯一的 button');
  return 'text=' + JSON.stringify(label);
}

// The caller has already established selected + no worker. The final local
// comparison and the single dispatch claim still run under BEGIN IMMEDIATE.
export async function inspectSelected(page, manual, {site,action,label,current,controls,live}) {
  checkManual(manual,action);
  const {kind,platform} = action;
  if (kind === 'resume_sent') {
    if (platform !== 'boss' || manual.threadId !== action.target || manual.fileName !== action.fileName ||
        live?.id !== action.latestMessageId || live.direction !== 'incoming' ||
        label !== (action.dispatchedAt ? '确定' : '发简历')) {
      throw new Error('会话、来信或附件名称已变化');
    }
    const selector = action.dispatchedAt ? '.chat-conversation .panel-resume .btn-sure-v2' :
      '.chat-conversation .toolbar-btn[d-c="62009"]:not(.unable)';
    const matches = await page.evaluate(({selector,company,title,label}) => {
      const chats = [...document.querySelectorAll('.chat-conversation')].filter(el=>el.getClientRects().length);
      if (chats.length !== 1) return false;
      const [chat] = chats;
      const buttons = [...document.querySelectorAll(selector)].filter(el=>el.getClientRects().length);
      return location.hostname === 'www.zhipin.com' && location.pathname === '/web/geek/chat' &&
        buttons.length === 1 && chat.contains(buttons[0]) && !buttons[0].disabled &&
        buttons[0].getAttribute('aria-disabled') !== 'true' &&
        buttons[0].innerText.trim() === label && (label !== '确定' ||
          buttons[0].closest('.panel-resume')?.innerText.replace(/\s/g,'') === '确定向Boss发送简历吗？Boss确认后，该附件简历将直接发送至对方邮箱取消确定') &&
        chat?.querySelector('.base-info')?.innerText.split('\n').includes(company) &&
        chat.innerText.split('\n').includes(title) && !/已发送.*简历|附件简历|请求发送简历/.test(chat.querySelector('.im-list')?.innerText ?? '');
    },{selector,company:action.job.company,title:action.job.title,label});
    if (!matches) throw new Error('无法核对原会话的可用附件按钮');
    return {selector};
  }
  const composer = kind === 'contact' && label === '发送';
  const consent = kind === 'apply' && site.spec.selectedApply?.includes(label);
  // Liepin can send a default greeting as soon as the job-page control is clicked.
  const greeting = platform === 'liepin'
    ? action.usePlatformGreeting === true && action.control === '聊一聊' && label === action.control
    : site.spec.greet?.includes(label);
  const allowed = kind === 'apply' ? site.spec.apply.includes(label) || consent
    : kind === 'message' || composer ? label === '发送' : greeting;
  if (!allowed || (composer && action.usePlatformGreeting)) throw new Error('操作与本次授权不符');
  if (consent) requiredString(manual.consent, '已核对且在授权范围内的同意事项');
  const chat = (composer || (kind === 'message' && !live?.id)) && ['liepin','zhaopin'].includes(platform)
    ? await site.visibleChat(page) : null;
  const observed = await readElements(page,manual,site.spec);
  if (observed.href !== current.href) throw new Error('页面已切换，请重新核对');
  if (observed.ambiguousIdentity || (observed.identity && observed.identity !== (current.identity || manual.identity))) {
    throw new Error('页面账号已变化');
  }
  const selector = clickTarget(label,controls,manual,observed);
  if (kind === 'apply' || (kind === 'contact' && !composer)) {
    checkJob(current.href, observed.jobLink, platform, action.jobId ?? action.target);
    if (kind === 'contact' && manual.peer) verifyPeer(manual, observed);
    if (manual.scope ? observed.handled : controls.some(c=>['已申请','已投递','继续沟通','继续聊','沟通中'].includes(c))) {
      throw new Error('岗位已处理，请核实原记录');
    }
  }
  if (kind !== 'apply' && !action.usePlatformGreeting) {
    const filled = manual.editor ? observed.text : current.text;
    if (filled !== action.text || (kind === 'contact' && !composer && current.text && current.text !== action.text)) {
      throw new Error('输入框或招呼原文与登记不符');
    }
  }
  if (composer) {
    verifyPeer(manual,observed);
    if (observed.jobLink || publicJobUrl(current.href,platform)) checkJob(current.href,observed.jobLink,platform,action.jobId);
    if (live || chat?.latest || observed.last) throw new Error('已有聊天记录，不能作为首次开聊');
  }
  if (kind === 'message') {
    // Zhaopin's IM client exposes the active session in the URL, even when
    // the message pane has no data-thread-id. Older local IDs can be aliases.
    if (platform === 'zhaopin') {
      const ids = new URL(current.href).searchParams.getAll('sessionId');
      if (action.threadUrl) ids.push(...new URL(action.threadUrl).searchParams.getAll('sessionId'));
      if (/^[a-f0-9]{32}$/i.test(action.target)) ids.push(action.target);
      if (new Set(ids.filter(Boolean)).size > 1) throw new Error('智联已切换会话，请核对当前收件人');
    }
    if ((current.threadId && current.threadId !== action.target && platform !== 'boss') ||
        (live?.threadId && live.threadId !== action.target)) throw new Error('当前会话与登记不符');
    if (manual.peer || !live?.id) verifyPeer(manual,observed);
  }
  return { selector, observed, chat };
}

export function verifySelectedMessage(manual, selection, live, latest) {
  if (live?.id || !latest) return;
  const last = selection.chat?.latest;
  if ((last?.direction && last.direction !== latest.direction) ||
      (live?.direction && live.direction !== latest.direction) ||
      (last?.text && last.text.trim() !== latest.text)) throw new Error('页面最新消息与本地会话不一致，请先同步');
  // If the site reader lacks a direction, the assistant checks the bubble
  // alignment and supplies the selector for the sequence, not a fixed index.
  const direction = last?.direction ?? live?.direction ?? manual.last?.direction;
  const text = manual.last ? selection.observed.last : last?.text?.trim();
  if (direction !== latest.direction || text !== latest.text ||
      (manual.last && manual.last.direction !== latest.direction)) {
    throw new Error('请核对末条非系统消息的内容与方向，变化后先重新同步');
  }
}
