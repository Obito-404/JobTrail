// BOSS local thread IDs can be synthetic. Only the latest visible native
// message and its direction identify the live conversation for a reply.
export function readBossMessage(allowRoleOnly = false) {
  if (location.hostname !== 'www.zhipin.com' || location.pathname !== '/web/geek/chat') return null;
  const selected = document.querySelectorAll('.user-list-content .friend-content.selected');
  const header = document.querySelector('.chat-conversation .base-info');
  if (selected.length!==1 || !header) return null;
  const names = [...selected[0].querySelectorAll('.name-box span')].map(el=>el.innerText.trim());
  const labels = [...header.querySelectorAll('span')].map(el=>el.innerText.trim());
  if (!names[0] || !names[1] || labels[0]!==names[0]) return null;
  if (!labels.includes(names[1]) && (!allowRoleOnly || !names[2] || !labels.includes(names[2]) ||
      !selected[0].innerText.includes(names[1]))) return null;
  const bubbles = document.querySelectorAll('.chat-conversation .im-list .message-item:not(.item-system)');
  const last = bubbles[bubbles.length-1];
  if (!last?.getClientRects().length) return null;
  return { id:last.getAttribute('data-mid'),
    direction:last.classList.contains('item-friend') ? 'incoming'
      : last.classList.contains('item-myself') ? 'outgoing' : null };
}

// Visible page controls only. Unknown layouts fall back to interactive review.
export default {
  "card": ".job-card-wrapper, .job-card-box, .job-card-body",
  "title": ".job-name, .job-title",
  "company": ".company-name, .boss-name",
  "salary": ".salary, .job-salary",
  "area": ".job-area, .company-location",
  "identity": ".nav-figure .label-name, .nav-figure .user-name, .nav-figure .name, .nav-figure .label-text",
  "threads": ".user-list-content li .friend-content",
  "chat": "https://www.zhipin.com/web/geek/chat",
  "interviews": "https://www.zhipin.com/web/geek/recommend?tab=3&page=1",
  "apply": [
    "立即投递",
    "投递简历"
  ],
  "greet": [
    "立即沟通"
  ]
};
