import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  openStore, saveActiveAccount, saveJobs, saveChat, saveJobProgress, syncHistory, saveGrant,
  listActions, listPipeline, reserveAction, validateDispatch, saveMessages, saveCompany, transaction,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { setArchived, saveThreadSettings } from '../.agents/skills/jobtrail/scripts/followups.mjs';
import { saveInterview } from '../.agents/skills/jobtrail/scripts/interviews.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'jobtrail-selected-thread-'));
  const db = openStore(DatabaseSync, dir, true);
  t.after(() => { db.close(); rmSync(dir, { recursive:true, force:true }); });
  const account = { platform:'boss', account:'demo' };
  const job = { ...account, jobId:'job' };
  const primary = { ...job, threadId:'primary', recruiter:'原联系人', threadUrl:'https://example.org/primary' };
  const other = { ...job, threadId:'other', recruiter:'接手人', threadUrl:'https://example.org/other' };
  const checkedAt = '2026-12-01T10:30:00.000Z';
  saveActiveAccount(db, { ...account, evidence:'测试账号' });
  saveJobs(db, [{ platform:'boss', id:job.jobId, title:'工程师', company:'测试公司' }]);
  syncHistory(db, [{ ...primary, kind:'contact', initiatedByUser:true, eventAt:checkedAt, evidence:'首次沟通' }]);
  saveJobProgress(db, [{ ...primary, stage:'talking', readWithoutReply:true, checkedAt, evidence:'原会话进展' }]);
  saveChat(db, { ...primary, messages:[{ id:'p', direction:'outgoing', text:'谢谢', sentAt:checkedAt }] });
  saveChat(db, { ...other, messages:[{ id:'q', direction:'incoming', text:'请介绍项目', sentAt:'2026-12-01T10:00:00Z' }] });
  const reply = { ...other, kind:'message', operation:'reply:q', authorization:'selected', text:'做过工程项目' };
  const reserve = (changes = {}) => {
    const { id } = reserveAction(db, { ...reply, ...changes });
    const action = listActions(db, 'boss', 'demo', []).find(row => row.id === id).body;
    return () => transaction(db, () => validateDispatch(db, id, action));
  };
  return { db, account, primary, other, checkedAt, reply, reserve };
}

test('同岗位转介给第二位 HR 时仅手动回复使用该会话自己的依据', t => {
  const { db, account, other, reply, reserve } = fixture(t);
  const pipeline = opts => listPipeline(db, 'boss', 'demo', [], { includeUnlinked:true, ...opts });
  const before = pipeline();
  assert.equal(before.length, 1);
  assert.equal(before[0].threadId, 'primary');
  assert.deepEqual(pipeline({ thread:other.threadId }), []);
  saveGrant(db, { ...account, kind:'reply', enabled:true });
  assert.throws(() => reserveAction(db, { ...reply, authorization:'standing' }), /关联/);
  saveThreadSettings(db, { ...other, stopped:true });
  const [row] = pipeline({ thread:other.threadId, selectedReplyJobId:other.jobId });
  assert.equal(row.recruiter, other.recruiter);
  assert.equal(row.threadUrl, other.threadUrl);
  assert.equal(row.latestMessageId, 'q');
  assert.equal(row.stopped, true);
  assert.equal(row.lastOutboundAt, null);
  assert.equal(row.stageEvidence, null);
  assert.equal(row.readCheckedAt, null);
  assert.equal(row.readEvidence, null);
  assert.equal(row.needsReply, true);
  const recheck = reserve();
  assert.doesNotThrow(recheck);
  assert.deepEqual(pipeline(), before);
});

test('转介不会绕过对原岗位或指定会话的限制，派发时重查关联和末条来信', t => {
  t.mock.timers.enable({ apis:['Date'], now:Date.parse('2026-12-01T11:00:00Z') });
  for (const change of [
    ({db, primary, checkedAt}) => saveJobProgress(db, [{ ...primary, checkedAt, stage:'rejected', evidence:'拒绝' }]),
    ({db, primary}) => setArchived(db, primary, true),
    ({db, other}) => setArchived(db, { ...other, jobId:null }, true),
    ({db, other}) => saveThreadSettings(db, { ...other, handledId:'q' }),
    ({db, other, checkedAt}) => saveThreadSettings(db, { ...other, checkedAt, evidence:'无需回复', needsReply:false }),
    ({db, other}) => saveMessages(db, [{ ...other, id:'new', direction:'incoming', text:'新来信' }]),
    ({db, other}) => saveMessages(db, [{ ...other, id:'sent', direction:'outgoing', text:'已发信' }]),
    ({db, other}) => saveMessages(db, [{ ...other, jobId:'second', id:'conflict', direction:'incoming',
      text:'其他岗位', sentAt:'2026-12-01T09:00:00Z' }]),
    ({db, other, checkedAt}) => saveJobProgress(db, [{ ...other, checkedAt, jobId:'second', stage:'waiting', evidence:'其他岗位' }]),
    ({db, primary}) => saveInterview(db, { status:'expired' }, { ...primary, company:'测试公司' }),
    ({db}) => saveCompany(db, { name:'测试公司', mode:'blocked' }),
  ]) {
    const sample = fixture(t);
    const recheck = sample.reserve();
    change(sample);
    assert.throws(recheck, /最新 HR|黑名单/);
  }
});

test('转介会话只接受晚于岗位与会话归档的真实新来信，保留原归档', t => {
  t.mock.timers.enable({ apis:['Date'], now:Date.parse('2026-11-30T10:00:00Z') });
  const { db, primary, other, reserve } = fixture(t);
  setArchived(db, { ...primary, latestMessageId:'p' }, true);
  t.mock.timers.tick(3600_000);
  setArchived(db, { ...other, jobId:null, latestMessageId:'prior' }, true);
  t.mock.timers.tick(86400_000);
  const recheck = reserve();
  assert.doesNotThrow(recheck);
  setArchived(db, { ...other, jobId:null, latestMessageId:'newer' }, true);
  assert.throws(recheck, /最新 HR/);
});

test('转介会话缺少时间、与归档同时、仍是原归档消息时不能重开', t => {
  t.mock.timers.enable({ apis:['Date'], now:Date.parse('2026-12-01T10:00:00Z') });
  const { db, primary, other, reserve } = fixture(t);
  setArchived(db, { ...primary, latestMessageId:'p' }, true);
  const recheck = reserve();
  assert.throws(recheck, /最新 HR/);
  t.mock.timers.tick(3600_000);
  saveMessages(db, [{ ...other, id:'q', direction:'incoming', text:'请介绍项目', sentAt:null }]);
  assert.throws(recheck, /最新 HR/);
  setArchived(db, { ...other, jobId:null, latestMessageId:'q' }, true);
  t.mock.timers.tick(3600_000);
  saveMessages(db, [{ ...other, id:'q', direction:'incoming', text:'请介绍项目', sentAt:new Date().toISOString() }]);
  assert.throws(recheck, /最新 HR/);
});

test('转介回复不能靠待发动作自行建立会话与岗位的关联', t => {
  const { db, account, reserve } = fixture(t);
  saveMessages(db, [{ ...account, threadId:'unlinked', id:'q', direction:'incoming', text:'您好' }]);
  const recheck = reserve({ threadId:'unlinked' });
  assert.throws(recheck, /最新 HR/);
});

test('同岗位已取消面试时可以按用户指定回复接手人，原会话已处理状态不影响接手人的来信', t => {
  const { db, primary, other, reserve } = fixture(t);
  saveMessages(db, [{ ...primary, id:'q', direction:'incoming', text:'原联系人来信' }]);
  saveThreadSettings(db, { ...primary, handledId:'q' });
  saveThreadSettings(db, { ...other, stopped:true });
  saveInterview(db, { status:'cancelled' }, { ...primary, company:'测试公司' });
  const recheck = reserve();
  assert.doesNotThrow(recheck);
  saveThreadSettings(db, { ...other, handledId:'q' });
  assert.throws(recheck, /最新 HR/);
});
