export const platforms = {
  '51job': {
    name: '前程无忧',
    home: 'https://we.51job.com/pc/search',
    probe: 'https://we.51job.com/pc/my/myjob',
    domain: '51job.com',
    loginRoute: '^/login(?:[./]|$)',
    protectedRoute: '^/pc/my/myjob',
    signedIn: [['在线简历', '添加求职意向'], ['在线简历', '投递记录'], ['退出登录']],
    guest: ['登录', '立即登录', '登录/注册', '登录注册', '请先登录'],
  },
  boss: {
    name: 'BOSS直聘',
    home: 'https://www.zhipin.com/',
    probe: 'https://www.zhipin.com/',
    domain: 'zhipin.com',
    loginRoute: '^/(?:web/user(?:/|$)|login(?:[./]|$))',
    signedIn: [['消息', '简历'], ['消息', '我的简历'], ['沟通', '在线简历'], ['退出登录']],
    guest: ['登录', '登录/注册', '登录注册', '请先登录'],
  },
  liepin: {
    name: '猎聘',
    home: 'https://www.liepin.com/',
    probe: 'https://c.liepin.com/',
    domain: 'liepin.com',
    loginRoute: '^/(?:c/)?login(?:[./]|$)',
    protectedHost: 'c.liepin.com',
    protectedRoute: '^/$',
    blockedHosts: ['safe.liepin.com'],
    signedIn: [['简历', '我的投递'], ['简历', '简历隐私'], ['编辑简历', '我的投递']],
    guest: ['登录', '立即登录', '登录/注册', '登录注册'],
  },
  zhaopin: {
    name: '智联招聘',
    home: 'https://www.zhaopin.com/',
    probe: 'https://i.zhaopin.com/resume',
    domain: 'zhaopin.com',
    loginRoute: '^/(?:login|signin)(?:[./]|$)',
    protectedRoute: '^/resume(?:/|$)',
    signedIn: [['在线简历', '简历管理'], ['我的简历', '简历管理'], ['编辑简历', '求职意向'], ['退出登录']],
    guest: ['登录', '立即登录', '登录/注册', '登录注册'],
  },
};

// This function executes in the page. Only a classification leaves the page.
export function loginStatus(rules) {
  const host = location.hostname;
  if (host !== rules.domain && !host.endsWith('.' + rules.domain)) {
    return 'unknown';
  }
  if (rules.blockedHosts?.includes(host)) return 'blocked';

  const headings = document.querySelectorAll('h1, h2, h3, [role="dialog"]');
  const headingsText = [...headings].map(node => node.innerText).join(' ');
  if (/滑动验证|安全验证|访问异常|访问受限|人机验证|访问频繁/.test(document.title + headingsText)) {
    return 'blocked';
  }

  const controls = document.querySelectorAll('header *, nav *, a, button, [role="button"], [class*="nav"] li');
  const labels = new Set([...controls]
    .filter(node => node.getClientRects().length > 0)
    .map(node => (node.innerText || '').replace(/\s+/g, '').replace(/\d+\+?$/, '')));
  const body = document.body?.innerText || '';
  const onLoginRoute = new RegExp(rules.loginRoute).test(location.pathname);
  const hasGuestControl = rules.guest.some(label => labels.has(label));
  if (onLoginRoute && /登录|验证码|手机号/.test(body)) return 'needs_login';
  if (hasGuestControl || /请先登录|登录后查看/.test(body.slice(0, 1600))) return 'needs_login';

  if (rules.protectedRoute) {
    const onProtectedPage = (!rules.protectedHost || host === rules.protectedHost) && new RegExp(rules.protectedRoute).test(location.pathname);
    if (onProtectedPage && rules.signedIn.some(group => group.every(label => body.includes(label)))) return 'signed_in';
  } else if (rules.signedIn.some(group => group.every(label => labels.has(label)))) {
    return 'signed_in';
  }
  return null;
}

// Invoked inside ego-browser by the doctor command.
export async function probeLogins(ids,directory) {
  const {DatabaseSync}=await import('node:sqlite');
  const {openStore}=await import('./core.mjs');
  const {visitPage,stopAccess}=await import('./access/browser.mjs');
  const task = await createTaskSpace('JobTrail doctor ' + Date.now() + '-' + Math.random().toString(36).slice(2, 7));
  console.log('JOBTRAIL_SPACE ' + task.name);
  const page = task.page('p1');
  const results = {};

  const db=openStore(DatabaseSync,directory,true);
  try {
    await checkPages();
  } finally { db.close(); }
  console.log('JOBTRAIL_LOGIN ' + JSON.stringify(results));

  async function checkPages() {
    for (const id of ids) {
      try {
        if (task.ownership !== 'agent') {
          console.log('JOBTRAIL_USER_CONTROL');
          break;
        }
        await visitPage(page,db,{platform:id,url:platforms[id].probe,timeout:10000,loginProbe:true});
        await page.waitForFunction(loginStatus, platforms[id], { timeout: 4500 }).catch(error => {
          if (!/timeout|timed out/i.test(error.message)) throw error;
        });
        results[id] = await page.evaluate(loginStatus, platforms[id]) || 'unknown';
        if (results[id]==='blocked') stopAccess(db,null,id,'blocked');
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/hand.?off|unassigned|ownership|user control|space.*inactive/i.test(message)) {
          console.log('JOBTRAIL_USER_CONTROL');
          break;
        }
        results[id] = error.platformStatus==='login'?'needs_login':error.platformStatus?'blocked':'unavailable';
      }
    }
  }
}

export async function closeProbe(name) {
  const task = await useTaskSpace(name);
  await task.finish({ keep: [] });
}
