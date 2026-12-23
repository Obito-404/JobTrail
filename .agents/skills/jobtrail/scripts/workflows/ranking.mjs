// An outcome is a tie-breaker, never a filter. Count verified replies and
// interview invitations only once per job, using this platform/account's rows.
export function orderDetails(ids, jobs, pipeline, roles) {
  const groups = new Map();
  const role = title => roles.filter(r=>r!=='不限' && title?.toLowerCase().includes(r.toLowerCase()))
    .sort((a,b)=>b.length-a.length)[0];
  const seen = new Set();
  for (const entry of pipeline) {
    if (!entry.jobId || seen.has(entry.jobId) || !(entry.applied || entry.resumeSent)) continue;
    const name = role(entry.title);
    const interview = entry.stage==='interview' || Boolean(entry.interview && !['cancelled','expired'].includes(entry.interview.status));
    if (!name || !interview && !['waiting','replied'].includes(entry.resumeReply)) continue;
    seen.add(entry.jobId);
    const stats = groups.get(name) ?? { role:name, known:0, replies:0, interviews:0 };
    stats.known++;
    if (entry.resumeReply==='replied') stats.replies++;
    if (interview) stats.interviews++;
    groups.set(name,stats);
  }
  const evidence = [...groups.values()].filter(s=>s.known>=5);
  if (!evidence.length) return { detailIds:ids, ranking:[] };
  const score = id => {
    const sample = groups.get(role(jobs.get(id)?.title));
    if (!sample || sample.known<5) return 0;
    return (sample.replies+sample.interviews)/(sample.known+5);
  };
  return { detailIds:[...ids].sort((a,b)=>score(b)-score(a)), ranking:evidence };
}
