import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  openStore, saveActiveAccount, savePreferences, saveResume, saveJobs, saveMatches,
  reserveAction, finishAction, listHistory, listMessages, saveChat, chats, chatTranscript, chatKey,
} from '../.agents/skills/jobtrail/scripts/store.mjs';
import { saveRoundReport } from '../.agents/skills/jobtrail/scripts/round-reports.mjs';
import { readSnapshot } from '../dashboard/snapshot.mjs';

function fixture(t, platform) {
  t.mock.timers.enable({ apis:['Date'], now:Date.parse('2026-12-01T04:00:00Z') });
  const directory = mkdtempSync(join(tmpdir(), 'jobtrail-contact-'));
  const db = openStore(DatabaseSync, directory, true);
  t.after(() => { db.close(); rmSync(directory, { recursive:true, force:true }); });
  const account = { platform, account:'demo' };
  saveActiveAccount(db, { ...account, evidence:'测试账号' });
  savePreferences(db, { roles:['工程师'], locations:['上海'], platforms:[platform] });
  const resume = saveResume(db, directory, { label:'测试简历', content:'工程项目', facts:['项目经验'] });
  const job = { platform, id:'123', company:'测试公司', title:'工程师', description:'负责工程项目', location:'上海' };
  saveJobs(db, [job]);
  saveMatches(db, [{ platform, id:job.id, role:job.title, level:'high', strengths:['项目经验'],
    reason:'项目相关', advice:'推荐', resumeId:resume.id }]);
  const request = { ...account, jobId:job.id, resumeId:resume.id, kind:'contact', authorization:'selected',
    historyEmpty:true, ...(platform === 'boss' ? { control:'立即沟通', usePlatformGreeting:true }
      : { control:'聊一聊', text:'希望了解工程项目的工作内容。', greetingStyle:'problem' }) };
  const { id, actionUid } = reserveAction(db, request);
  const thread = { ...account, jobId:job.id, threadId:'thread' };
  const eventAt = new Date().toISOString();
  const verify = () => finishAction(db, { id, actionUid, status:'verified', threadId:thread.threadId, eventAt, evidence:'我方已开聊' });
  return { db, id, actionUid, request, thread, eventAt, verify, snapshot:() => readSnapshot(directory) };
}

test('猎聘首次招呼按原文展示，补采同一气泡后不重复，回信计入招呼效果', t => {
  const { db, id, request, thread, eventAt, verify, snapshot } = fixture(t, 'liepin');
  saveRoundReport(db, 'apply', { roundId:'first', targets:{ liepin:[{ id:thread.jobId, actionIds:[id] }] } });
  assert.equal(snapshot().dailyReport.apply.total.pending, 1);
  verify();
  const [chat] = chats(db);
  assert.equal(chat.outgoing, 1);
  assert.equal(chat.messages[0].text, request.text);
  assert.equal(chat.messages[0].variant, '解决难题');
  assert.deepEqual(chatTranscript(db, chat.key), chat.messages);
  assert.deepEqual(listMessages(db), []);
  const before = snapshot();
  assert.equal(before.dailyReport.apply.total.contactOnly, 1);
  assert.equal(before.dailyReport.apply.total.sent, 0);
  assert.equal(before.effectiveness.copy[0].unknown, 1);
  assert.equal(JSON.stringify(before).includes(request.text), false);
  t.mock.timers.tick(60_000);
  saveChat(db, { ...thread, messages:[
    { id:'first', direction:'outgoing', text:request.text, sentAt:eventAt },
    { id:'answer', direction:'incoming', text:'您好', sentAt:new Date().toISOString() },
  ] });
  const transcript = chatTranscript(db, chat.key);
  assert.equal(transcript.length, 2);
  assert.equal(transcript[0].id, 'first');
  assert.equal(transcript[0].variant, '解决难题');
  assert.equal(chats(db)[0].outgoing, 1);
  assert.equal(snapshot().effectiveness.copy[0].replyRate, 1);
});

test('BOSS 默认招呼只计已开聊，未同步真实原文时不生成气泡及文案分类', t => {
  const { db, thread, verify, snapshot } = fixture(t, 'boss');
  verify();
  const board = snapshot();
  assert.equal(board.platformStats.boss.contactOnly, 1);
  assert.equal(board.platformStats.boss.resumesSent, 0);
  assert.equal(board.dailyReport.apply.total.contactOnly, 1);
  assert.equal(board.workplaceJobs[0].applicationState, 'contactOnly');
  assert.deepEqual(board.effectiveness.copy, []);
  assert.deepEqual(chats(db), []);
  assert.equal(chatTranscript(db, chatKey(thread)), null);
  saveChat(db, { ...thread, messages:[{ id:'first', direction:'outgoing', text:'平台上实际看到的文案' }] });
  assert.deepEqual(chatTranscript(db, chatKey(thread)).map(m => m.text), ['平台上实际看到的文案']);
  assert.deepEqual(snapshot().effectiveness.copy, []);
});

test('批次外待核实和未点击的开聊按岗位统计，均不生成发信或投递记录', t => {
  const { db, id, actionUid, request, snapshot } = fixture(t, 'liepin');
  assert.equal(reserveAction(db, request).proceed, false);
  for (const status of ['pending','failed']) {
    if (status === 'failed') finishAction(db, { id, actionUid, status, evidence:'页面变化，未点击' });
    const board = snapshot();
    const totals = board.dailyReport.apply.total;
    assert.equal(totals[status], 1);
    assert.equal(totals.pending + totals.failed, 1);
    assert.equal(totals.contactOnly + totals.sent, 0);
    assert.deepEqual(board.workplaceJobs[0].applicationHistory.map(a => a.status), [status]);
    assert.deepEqual(board.effectiveness.copy, []);
    assert.deepEqual(chats(db), []);
    assert.deepEqual(listHistory(db, null, null, []), []);
  }
});
