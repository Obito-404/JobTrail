const sites = {
  '51job': ['jobs.51job.com', /^\/[^/]+\/(\d+)\.html$/i],
  boss: ['www.zhipin.com', /^\/job_detail\/([\w-]+)\.html$/i],
  liepin: ['www.liepin.com', /^\/(?:job|a)\/([\w-]+)\.shtml$/i],
  zhaopin: ['www.zhaopin.com', /^\/jobdetail\/([\w-]+)\.htm(?:l)?$/i],
};

export function publicJobUrl(value, platform, id) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    const alternate = url.hostname==='www.liepin.com' && /^\/lptjob\/(\d{8})\/?$/.exec(url.pathname);
    if (alternate) url.pathname='/job/19'+alternate[1]+'.shtml';
    for (const [key, [host, pattern]] of Object.entries(sites)) {
      if (platform && platform !== key || url.hostname !== host) continue;
      const match = pattern.exec(url.pathname);
      if (match && (!id || match[1] === id)) return url.origin + url.pathname;
    }
  } catch { return null; }
  return null;
}
