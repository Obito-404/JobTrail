import { claimRun, finishRun } from './queue.mjs';
import { runContext } from './authorization.mjs';
import { readPlan, runTimeout } from './state.mjs';
import { closingTime } from './limits.mjs';
import { store } from './store.mjs';
import { executeCodex } from './executor.mjs';
import { prepareRun } from '../workflows/incremental.mjs';
import { recordActivity } from './activity.mjs';

export async function runDue(directory, execute = executeCodex, clock = () => new Date(), signal, inspect) {
  const plan=store(directory, false, db => readPlan(db));
  if (!plan?.config.enabled) return;
  const work = store(directory, true, db => claimRun(db, clock()));
  if (!work) return;
  const controller = new AbortController();
  const stop = () => controller.abort('interrupted');
  signal?.addEventListener('abort', stop, { once: true });
  const now=clock();
  const timeLeft=closingTime(plan.config,now)-Number(now);
  const timeout = setTimeout(() => controller.abort(timeLeft<runTimeout?'closed':'timeout'), Math.min(timeLeft,runTimeout));
  const check = setInterval(() => {
    try { store(directory, false, db => runContext(db, work.id, clock())); }
    catch { stop(); }
  }, 5000);
  let failure;
  try {
    const pending = await prepareRun(directory, work, clock, controller.signal, inspect);
    if (pending && !controller.signal.aborted) {
      store(directory, true, db => {
        runContext(db,work.id,clock());
        recordActivity(db,work.id,'executor',null,{},clock());
      });
      failure = await execute({ directory, ...pending, signal:controller.signal });
    }
  } catch { failure = 'error'; }
  finally {
    clearInterval(check);
    clearTimeout(timeout);
    signal?.removeEventListener('abort', stop);
  }
  return store(directory, true, db => finishRun(db, work.id, controller.signal.reason ?? failure, clock()));
}
