import { readBossMessage } from './platforms/boss.mjs';

// These functions run on the rendered BOSS communication page. Only the contact
// list is clicked. No editor, send button, attachment or hidden endpoint is used.
function listState() {
  if (location.hostname !== 'www.zhipin.com' || location.pathname !== '/web/geek/chat') return { stop:'page' };
  const header=document.title + (document.querySelector('h1')?.innerText ?? '');
  if (/访问过于频繁|请求过于频繁|Too Many Requests/i.test(header)) return { stop:'limited' };
  if (/安全验证|人机验证|滑动验证/.test(header)) return { stop:'blocked' };
  if (document.querySelector('.label-list li.selected')?.innerText.trim() !== '全部') return { stop:'filter' };
  // Only reachable after the caller verified an empty unread filter. The
  // badge exists but stays blank until the first conversation is selected.
  if (!['','0'].includes(document.querySelector('.nav-chat-num')?.textContent.trim())) return { stop:'unread' };
  const list = document.querySelector('.user-list-content');
  if ([...list?.querySelectorAll('.friend-content [class*="unread"],.friend-content [class*="badge"],.friend-content [class*="red-dot"],.friend-content [class*="red-point"]') ?? []]
    .some(n=>n.getClientRects().length)) return {stop:'unread'};
  const row = list?.querySelector('li .friend-content')?.closest('li');
  if (!row?.offsetHeight) return { stop:'list' };
  const height = row.offsetHeight;
  const total = Math.round([...list.querySelectorAll(':scope > ul')].reduce((n,e) => n+e.offsetHeight,0)/height);
  return { total, height, end: list.querySelector('.boss-list-footer')?.innerText.includes('没有更多') };
}

function selectReadContact({ index, height }) {
  const list = document.querySelector('.user-list-content');
  if (!list || document.querySelector('.label-list li.selected')?.innerText.trim() !== '全部'
    || !['','0'].includes(document.querySelector('.nav-chat-num')?.textContent.trim())) return { stop:'unread' };
  const top = list.getBoundingClientRect().top;
  const item = [...list.querySelectorAll('li .friend-content')].find(el =>
    Math.round((el.closest('li').getBoundingClientRect().top - top + list.scrollTop) / height) === index);
  if (!item) return null;
  const rect = item.getBoundingClientRect();
  if (rect.top < top || rect.bottom > top + list.clientHeight) return null;
  if (item.querySelector('[class*="unread"],[class*="badge"],[class*="red-dot"],[class*="red-point"],[class*="count"]')) {
    return { skip:'unread' };
  }
  const names = [...item.querySelectorAll('.name-box span')].map(e=>e.innerText.trim());
  if (!names[0] || !names[1]) return { skip:'identity' };
  const tail = item.querySelector('.last-msg-text')?.innerText.trim();
  const dateLabel = item.querySelector('.time')?.innerText.trim();
  const state = item.querySelector('.message-status')?.innerText.trim();
  if (!item.classList.contains('selected')) item.querySelector('.name-text').click();
  return { names, tail, dateLabel, state };
}

function threadReady({ names }) {
  const active = document.querySelector('.user-list-content .friend-content.selected');
  const header = document.querySelector('.chat-conversation .base-info');
  const selected = [...(active?.querySelectorAll('.name-box span') ?? [])].map(el=>el.innerText.trim());
  const labels = [...(header?.querySelectorAll('span') ?? [])].map(el=>el.innerText.trim());
  return selected[0] === names[0] && selected[1] === names[1] && labels[0] === names[0]
    && (labels.includes(names[1]) || (labels.length===2 && names[2] && labels[1]===names[2]))
    && Boolean(document.querySelector('.chat-record .im-list .message-item[data-mid]'));
}

function readBubbles() {
  const chat = document.querySelector('.chat-conversation');
  const list = chat?.querySelector('.chat-record .im-list');
  if (!list) return null;
  const messages = [];
  let skipped = 0;
  for (const item of list.children) {
    const id = item.getAttribute('data-mid');
    const direction = item.classList.contains('item-myself') ? 'outgoing'
      : item.classList.contains('item-friend') ? 'incoming'
      : item.classList.contains('item-system') ? 'system' : null;
    const label = item.querySelector('.message-status')?.innerText.trim();
    const dateLabel = item.querySelector('.item-time')?.innerText.trim();
    const body = item.querySelector('.text-content, .message-card-top-title, .msg-dialog-title')
      ?? item.querySelector('.message-content .text') ?? (direction==='system' ? item.querySelector('.text') : null);
    let text = body?.innerText.trim();
    const emojis = '.emoj[title], .emoji-gif[title]';
    if (body?.querySelector(emojis)) {
      const clone = body.cloneNode(true);
      for (const em of clone.querySelectorAll(emojis)) em.replaceWith('[' + em.title + ']');
      for (const br of clone.querySelectorAll('br')) br.replaceWith('\n');
      text = clone.textContent.trim();
    }
    if (text && !item.querySelector('.text-content') && label && text.startsWith(label)) text = text.slice(label.length).trim();
    if (!text && item.querySelector('.message-content .text img, .message-content .image-content')) text = '[图片]';
    if (!id || !direction || !text) { skipped++; continue; }
    messages.push({id, direction, text, dateLabel, read: label==='已读' ? true : label==='未读' ? false : null});
  }
  return { messages, skipped,
    resumeCard: Boolean(list.lastElementChild?.querySelector('.dialog-icon.resume')),
    header: [...chat.querySelectorAll('.base-info span')].map(e=>e.innerText.trim()),
    title: chat.querySelector('.position-name')?.innerText.trim(),
    first: list.firstElementChild?.getAttribute('data-mid'),
    canScroll: list.parentElement.scrollHeight > list.parentElement.clientHeight + 1,
    more: Boolean(chat.querySelector('.pre-loading')?.innerText.trim()) };
}

// Single, already opened conversation. Do not touch the contact list when
// other rows are unread. A changed or incomplete last bubble invalidates it.
export async function visibleBossChat(page) {
  const chat=await page.evaluate(readBubbles);
  const latest=chat?.messages.findLast(m=>m.direction!=='system');
  if (!latest) return null;
  const live=await page.evaluate(readBossMessage,false);
  if (!live?.id || live.id!==latest.id || live.direction!==latest.direction) return null;
  return {messages:chat.messages,latest,readOnly:true,partial:Boolean(chat.skipped || chat.more || chat.canScroll)};
}

export async function collectBossChats(page, { start = 0, limit = 20, unreadChecked = false }, store, beforeAccess) {
  if (unreadChecked !== true) throw new Error('先在未读筛选确认没有未读联系人，再回到全部列表');
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('请指定有效的起点和会话数');
  }
  const info = { start, next:start, saved:0, incoming:0, outgoing:0, system:0, skipped:[], unsupported:0 };
  for (let index=start; index<start+limit; index++) {
    let status = await page.evaluate(listState);
    if (status.stop) return { ...info, stop:status.stop };
    if (index >= status.total && !status.end) {
      await beforeAccess();
      await page.evaluate(()=>{const el=document.querySelector('.user-list-content');el.scrollTop=el.scrollHeight;});
      await page.waitForFunction(n=>document.querySelector('.user-list-content')?.scrollHeight > n+100,
        status.total*status.height,{timeout:4000}).catch(()=>{});
      status = await page.evaluate(listState);
      if (status.stop) return { ...info, stop:status.stop };
    }
    info.total = status.total;
    info.endLoaded = Boolean(status.end);
    if (index >= status.total) return { ...info, stop:status.end ? 'end' : 'list' };
    await page.evaluate(({index,height})=>{
      const list=document.querySelector('.user-list-content');
      list.scrollTop=Math.max(0,(index-1)*height);
    }, {index,height:status.height});
    await page.snapshot();
    await beforeAccess();
    const selected = await page.evaluate(selectReadContact,{index,height:status.height});
    if (!selected || selected.stop) return { ...info, stop:selected?.stop ?? 'position' };
    const skip = reason => { info.skipped.push({index,reason}); info.next=index+1; };
    if (selected.skip) { skip(selected.skip); continue; }
    const ready = await page.waitForFunction(threadReady,selected,{timeout:3000}).catch(()=>false);
    if (!ready) {
      const state = await page.evaluate(listState);
      if (state.stop) return { ...info, stop:state.stop };
      skip('identity');
      continue;
    }
    let chat = await page.evaluate(readBubbles);
    if (chat?.canScroll) {
      for (let step=0;step<30;step++) {
        await beforeAccess();
        await page.evaluate(()=>{document.querySelector('.chat-record .chat-message').scrollTop=0;});
        const changed = await page.waitForFunction(first=>
          document.querySelector('.chat-record .im-list')?.firstElementChild?.getAttribute('data-mid') !== first,
          chat.first,{timeout:900}).catch(()=>false);
        chat = await page.evaluate(readBubbles);
        if (!changed || !chat?.canScroll) break;
        if (step === 29) chat.more = true;
      }
    }
    if (!chat?.messages.length || !await page.evaluate(threadReady,selected)) { skip('no-bubbles'); continue; }
    const last = chat.messages.at(-1);
    const human = chat.messages.findLast(m=>m.direction!=='system');
    const compact = value => value?.replace(/\s+/g,'');
    const tail = compact(selected.tail);
    if (!tail || (compact(last.text)!==tail && compact(human?.text)!==tail)) {
      // The contact list can show a different summary for a resume request.
      // Recheck the stable bubble ID and all three identity labels before accepting.
      if (!chat.resumeCard || !selected.names.every(name=>chat.header.includes(name))
        || (await page.evaluate(readBubbles))?.messages.at(-1)?.id !== last.id) { skip('last-message'); continue; }
      chat.more = true;
    }
    if (selected.state === '[已读]' && human?.direction === 'outgoing' && compact(human.text)===tail) human.read = true;
    const result = await store({ index, company:selected.names[1], recruiter:selected.names[0], title:chat.title,
      dateLabel:selected.dateLabel, observedAt:new Date().toISOString(), messages:chat.messages,
      partial: Boolean(chat.skipped || chat.more), skipped:chat.skipped });
    if (result?.skip) { skip(result.skip); continue; }
    info.saved++;
    info.unsupported+=chat.skipped;
    for (const msg of chat.messages) info[msg.direction]++;
    info.next=index+1;
  }
  return info;
}
