// Read-only transcript for web clients which do not expose stable native
// identifiers. Never manufacture a dispatch anchor from a name or message text.
export function readVisibleChat(spec) {
  if (!location.hostname.endsWith('.'+spec.domain)) return null;
  const visible=n=>n?.getClientRects().length>0;
  const one=s=>{
    const nodes=[...document.querySelectorAll(s)].filter(visible);
    return nodes.length===1 ? nodes[0] : null;
  };
  const lp=spec.id==='liepin';
  if (!lp && spec.id!=='zhaopin') return null;
  const selected=one(lp ? '.im-ui-contact-list-item.active' :
    '.im-session-item.is-active,.im-session-item--active,.im-session-item.active');
  const pane=one(lp ? '.im-ui-chat-container' : '.im-page__main');
  if (!selected || !pane) return null;
  const name=selected.querySelector(lp ? '.im-ui-contact-title-name' : '.im-session-item__name')?.innerText.trim();
  const title=!lp && selected.querySelector('.im-session-item__job')?.innerText.trim();
  const header=pane.innerText.split('\n').slice(0,12).join('\n');
  if (!name || !header.includes(name) || (title && !header.includes(title))) return null;
  const selector=lp ? '.im-ui-msg-list-content .im-ui-message-item' : '.im-message';
  const items=[...pane.querySelectorAll(selector)].filter(n=>visible(n) && !n.parentElement.closest(selector));
  // Some Zhaopin clients mark only our own bubbles. Require both the layout
  // and the actual left-hand avatar before inferring an inbound message.
  const incomingOnLeft=bubble=>{
    if (!bubble || typeof getComputedStyle!=='function' || getComputedStyle(bubble).flexDirection!=='row') return false;
    const avatar=bubble.querySelector('.im-message__bubble-avatar-wrap');
    const content=bubble.querySelector('.im-message__bubble-inner-wrap');
    if (!visible(avatar) || !visible(content)) return false;
    const a=avatar.getBoundingClientRect(), b=content.getBoundingClientRect();
    return a.width>0 && b.width>0 && a.right<=b.left;
  };
  const messages=items.map(n=>{
    const bubble=n.querySelector(lp ? '.im-ui-message-item-body' : '.im-message__bubble');
    const direction=lp
      ? bubble?.matches('.im-ui-message-item-send') ? 'outgoing'
        : bubble?.matches('.im-ui-message-item-receive,.im-ui-message-item-recv') ? 'incoming'
        : !bubble && n.querySelector('.im-ui-system-tip') ? 'system' : null
      : n.classList.contains('im-message--tip') ? 'system'
        : bubble?.classList.contains('im-message__bubble--me') ? 'outgoing'
        : bubble?.classList.contains('im-message__bubble--other') || incomingOnLeft(bubble) ? 'incoming' : null;
    // The wrapper comes before the text in DOM order and also includes the receipt.
    const content=lp ? n.querySelector('.im-ui-txt') ?? n.querySelector('.im-ui-message-item-normal-message-wrapper, .im-ui-system-tip:not(.format-time)')
      : n.querySelector('.im-msg-text') ?? n.querySelector('.im-message__toast, .im-message__bubble-inner');
    const receipt=n.querySelector(lp ? '.im-ui-message-read-status' : '.im-message__receipt')?.innerText.trim();
    return { direction, text:content?.innerText?.trim() || null,
      dateLabel:n.querySelector(lp ? '.format-time' : '.im-message__time')?.innerText.trim() || null,
      read:receipt==='已读' ? true : receipt==='未读' ? false : null };
  });
  return {messages,readOnly:true,latest:messages.findLast(m=>m.direction!=='system') ?? null};
}
