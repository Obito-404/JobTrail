import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveRunId } from '../.agents/skills/jobtrail/scripts/scheduler/state.mjs';
import { openStore, reserveAction, saveActiveAccount, saveMessages } from '../.agents/skills/jobtrail/scripts/store.mjs';
import { clickReserved } from '../.agents/skills/jobtrail/scripts/workflows/browser.mjs';

function clearRunId(t) {
  const original = process.env.JOBTRAIL_RUN_ID;
  delete process.env.JOBTRAIL_RUN_ID;
  t.after(() => {
    if (original === undefined) delete process.env.JOBTRAIL_RUN_ID;
    else process.env.JOBTRAIL_RUN_ID = original;
  });
}

test('运行 ID 只在两处都省略时进入手动模式，空值或冲突不能覆盖后台任务', t => {
  clearRunId(t);
  assert.equal(resolveRunId(), undefined);
  assert.equal(resolveRunId(null), undefined);
  assert.equal(resolveRunId(' run-a '), 'run-a');
  for (const value of ['', ' \t', false, 0, 1, {}, ['run-a']]) {
    assert.throws(() => resolveRunId(value), /运行 ID/);
  }
  process.env.JOBTRAIL_RUN_ID = 'run-a';
  assert.equal(resolveRunId(), 'run-a');
  assert.equal(resolveRunId(null), 'run-a');
  assert.equal(resolveRunId('run-a'), 'run-a');
  assert.throws(() => resolveRunId('run-b'), /运行 ID.*不一致/);
  assert.throws(() => resolveRunId(''), /运行 ID/);
  for (const value of ['', '  ']) {
    process.env.JOBTRAIL_RUN_ID = value;
    assert.throws(() => resolveRunId(), /运行 ID/);
    assert.throws(() => resolveRunId('run-a'), /运行 ID/);
  }
});

test('命令行在打开数据库前拒绝无效运行 ID，后台省略参数仍不能修改偏好', t => {
  const root = mkdtempSync(join(tmpdir(), 'jobtrail-run-id-'));
  t.after(() => rmSync(root, { recursive:true, force:true }));
  const script = fileURLToPath(new URL('../.agents/skills/jobtrail/scripts/jobs.mjs', import.meta.url));
  const env = { ...process.env, JOBTRAIL_DATA_DIR:join(root,'worker'), HOME:root, USERPROFILE:root, LOCALAPPDATA:root };
  delete env.JOBTRAIL_RUN_ID;
  function rejected(args, reason) {
    const result = spawnSync(process.execPath, [script,'prefs-save','--data-dir',join(root,'manual'),'--input','-',...args],
      { env, windowsHide:true, encoding:'utf8', input:'{"roles":["测试"]}' });
    assert.equal(result.status, 1, result.stderr);
    assert.match(JSON.parse(result.stdout).error, reason);
  }
  rejected(['--run-id='], /运行 ID/);
  rejected(['--run-id=   '], /运行 ID/);
  env.JOBTRAIL_RUN_ID = 'run-a';
  rejected(['--run-id=run-b'], /运行 ID.*不一致/);
  rejected([], /定时执行期间/);
  assert.deepEqual(readdirSync(root), []);
});

test('直接调用登记和点击同样继承运行 ID，不能借手动授权执行', async t => {
  clearRunId(t);
  const dir = mkdtempSync(join(tmpdir(), 'jobtrail-run-action-'));
  const db = openStore(DatabaseSync, dir, true);
  t.after(() => { db.close(); rmSync(dir, { recursive:true, force:true }); });
  const account = { platform:'boss', account:'demo' };
  saveActiveAccount(db, { ...account, evidence:'测试' });
  saveMessages(db, [{ ...account, threadId:'t', id:'q', direction:'incoming', text:'您好', sentAt:new Date().toISOString() }]);
  const input = { ...account, kind:'message', authorization:'selected', threadId:'t', operation:'reply:q', text:'您好' };
  process.env.JOBTRAIL_RUN_ID = 'expired';
  assert.throws(() => reserveAction(db, input), /自动求职|本轮/);
  assert.throws(() => reserveAction(db, input, 'other'), /运行 ID.*不一致/);
  delete process.env.JOBTRAIL_RUN_ID;
  const { id, actionUid, proceed } = reserveAction(db, input);
  assert.equal(proceed, true);
  const page = { evaluate:async () => assert.fail('不应访问浏览器') };
  process.env.JOBTRAIL_RUN_ID = 'expired';
  await assert.rejects(clickReserved(page, db, { id, actionUid, label:'发送' }), /不在本轮/);
  await assert.rejects(clickReserved(page, db, { id, actionUid, runId:'other', label:'发送' }), /运行 ID.*不一致/);
  const row = db.prepare('SELECT status, body FROM actions WHERE id=?').get(id);
  assert.equal(row.status, 'pending');
  assert.equal(JSON.parse(row.body).dispatchedAt, undefined);
});
