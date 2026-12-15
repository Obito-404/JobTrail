// The callback runs in the open job detail page through ego-browser's page.evaluate().
export function readPlatformWorkplaces(expectedUrl) {
  const expected = new URL(expectedUrl);
  const page = new URL(location.href);
  const empty = status => ({ status, points: [] });
  if (/^(?:滑动验证|安全验证|访问受限|人机验证|身份验证)/.test(document.title.trim())
    || /\/(?:security-check|captcha)(?:\/|$)/i.test(page.pathname)) return empty('verification');
  if (page.protocol !== 'https:' || page.origin !== expected.origin || page.pathname !== expected.pathname) {
    return empty('redirected');
  }

  function mapPoint(address, nativeLng, nativeLat, crs) {
    const number = value => typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
    const lng = number(nativeLng);
    const lat = number(nativeLat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || lng === 0 || lat === 0) return null;
    return {
      address: typeof address === 'string' ? address.trim() || null : null,
      lng, lat, crs, sourceUrl: page.origin + page.pathname,
    };
  }

  let points = [];
  if (page.hostname === 'www.zhipin.com' && /^\/job_detail\/[^/]+\.html$/.test(page.pathname)) {
    points = [...document.querySelectorAll('.job-location .job-location-map[data-lat]')].map(marker => {
      // BOSS uses the AMap marker format of longitude,latitude in data-lat.
      const [lng, lat] = marker.getAttribute('data-lat').split(',');
      return mapPoint(marker.getAttribute('data-content'), lng, lat, 'gcj02');
    });
  } else if (page.hostname === 'jobs.51job.com') {
    const id = page.pathname.match(/\/(\d+)\.html$/)?.[1];
    const details = Array.isArray(window.__NUXT__?.data) ? window.__NUXT__.data : [];
    const job = details.map(entry => entry?.jobInfo?.detailJobInfo).find(entry => entry && String(entry.jobId) === id);
    if (job) points = [mapPoint(job.address, job.lon, job.lat, 'bd09')];
  } else if (page.hostname === 'www.zhaopin.com') {
    const job = window.__INITIAL_STATE__?.jobDetail?.detailedPosition;
    if (job?.positionNumber && page.pathname === `/jobdetail/${job.positionNumber}.htm`) {
      // Zhaopin's Baidu map is explicitly initialized with BMAP_COORD_GCJ02.
      points = [mapPoint(job.workAddress, job.longitude, job.latitude, 'gcj02')];
    }
  }
  points = points.filter(Boolean);
  return points.length ? { status: 'found', points } : empty('no-coordinates');
}

export function workplacePatch(job, points) {
  if (!points.length) return null;
  const addresses = (Array.isArray(job.address) ? job.address : [job.address])
    .filter(address => typeof address === 'string' && address.trim());
  const patch = { platform: job.platform, id: job.id };
  if (!addresses.length) {
    const observed = [...new Set(points.map(point => point.address).filter(Boolean))];
    if (observed.length) patch.address = observed;
    patch.workplaceCoordinates = points.filter(point => point.address || points.length === 1);
    return patch.workplaceCoordinates.length ? patch : null;
  }

  const city = typeof job.location === 'string' ? job.location.trim().replace(/市$/, '') : '';
  function addressKey(value) {
    const text = value.normalize('NFKC').trim().replace(/^(?:工作地址|工作地点|上班地址|职位地址)\s*:?\s*/, '')
      .replace(/\s+/g, '');
    if (!city || !text.startsWith(city)) return text;
    return text.slice(city.length).replace(/^市/, '') || text;
  }
  patch.workplaceCoordinates = [];
  for (const point of points) {
    const observed = point.address ? addressKey(point.address) : '';
    const exact = addresses.filter(address => addressKey(address) === observed);
    const sameSite = exact.length ? exact : addresses.filter(address => {
      const saved = addressKey(address);
      return Math.min(saved.length, observed.length) >= 5 && (saved.endsWith(observed) || observed.endsWith(saved));
    });
    if (sameSite.length === 1) patch.workplaceCoordinates.push({ ...point, address: sameSite[0] });
  }
  return patch.workplaceCoordinates.length ? patch : null;
}
