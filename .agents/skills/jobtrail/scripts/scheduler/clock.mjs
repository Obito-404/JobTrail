import { inWindow, limits } from './limits.mjs';

const minutes = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
export function currentSlot(config,item,now) {
  const origin=new Date(item.at ?? item.after);
  if (origin.toDateString()!==now.toDateString() || !inWindow(config,now)) return false;
  if (item.task==='jobs') return +now-Number(origin)<45*60_000;
  if (+now-Date.parse(item.after)>45*60_000) return false;
  const t=now.getHours()*60+now.getMinutes();
  return t>=minutes(config.progress.start) && t<=minutes(config.progress.end);
}

export function slots(config, day) {
  const entries = new Map();
  for (const key of ['progress', 'jobs']) {
    const task = config[key];
    if (!task.enabled || (task.days === 'weekdays' && [0, 6].includes(day.getDay()))) continue;
    const times = task.times?.map(minutes) ?? [];
    if (key === 'progress') {
      for (let t = minutes(task.start); t <= minutes(task.end); t += Math.max(task.interval,limits.intervalMinutes)) times.push(t);
    }
    for (const t of times) {
      const date = new Date(day);
      date.setHours(Math.floor(t / 60), t % 60, 0, 0);
      if (!inWindow(config,date)) continue;
      const at = date.toISOString();
      entries.set(at, [...(entries.get(at) ?? []), key]);
    }
  }
  return [...entries].sort(([a], [b]) => a.localeCompare(b));
}

export function nextSlot(config, now, last, sites=[]) {
  for (let i = 0; i <= 7; i++) {
    const day = new Date(now);
    day.setDate(day.getDate() + i);
    for (const [at, tasks] of slots(config, day)) {
      if (Date.parse(at) + 60_000 <= +now) continue;
      if (sites.length && !sites.some(site=>!site.hold && (i || !site.exhausted) && site.nextAt<=Date.parse(at)+59_999)) continue;
      const pending = tasks.filter(key => !last[key] || last[key] < at);
      if (pending.length) return { at, tasks: pending };
    }
  }
  return null;
}
