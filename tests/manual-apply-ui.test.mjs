import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { readDashboardProfile } from '../dashboard/profile-service.mjs';

const require = createRequire(new URL('../dashboard/package.json', import.meta.url));
const { createSSRApp } = require('vue');
const { renderToString } = require('vue/server-renderer');
const script = readFileSync(new URL('../dashboard/profile.js', import.meta.url), 'utf8');
const platforms = { boss:'BOSS 直聘', liepin:'猎聘', '51job':'前程无忧', zhaopin:'智联招聘' };

function fixture(mode = 'ask') {
  const source = readDashboardProfile(join(tmpdir(), randomUUID()));
  Object.assign(source.preferences, { platforms:['boss','liepin','51job'], locations:['上海'], roles:['开发'],
    allowReviewCategories:['作息'], manualApply:mode });
  source.manualApplyAccounts = [
    { platform:'boss', label:'示例甲', authorized:mode === 'direct' },
    { platform:'liepin', label:'新账号乙', authorized:false },
    { platform:'zhaopin', label:'未选平台丙', authorized:false },
  ];
  source.versions.manualApply = 'account-version';
  const requests = [];
  const window = { scrollTo() {} };
  async function fetch(url, options) {
    const body = JSON.parse(options.body);
    requests.push({ url, body });
    const result = structuredClone(source);
    Object.assign(result.preferences, body.preferences);
    if (body.preferences.manualApply === 'direct') {
      for (const row of result.manualApplyAccounts) row.authorized = result.preferences.platforms.includes(row.platform);
    }
    return { ok:true, json:async () => result };
  }
  runInNewContext(script, { window, fetch, clearTimeout });
  const panel = window.JobTrailProfile;
  const page = { ...panel.data(), ...panel.methods, platforms, $emit() {} };
  for (const [key, get] of Object.entries(panel.computed)) Object.defineProperty(page, key, { get });
  page.fill(source);
  const render = async (overviewMode = false) => {
    const app = createSSRApp({ ...panel, data:() => ({ ...panel.data(), source:page.source, prefs:page.prefs,
      reauthorizeManualApply:page.reauthorizeManualApply, overviewMode }) }, { connected:true, platforms, jobs:[] });
    app.component('job-list', { render:() => null });
    return renderToString(app);
  };
  return { page, render, requests };
}

test('手动搜岗与未知条件分别显示和保存，单独调整投递方式不触发筛选试算', async () => {
  const { page, render, requests } = fixture();
  const overview = await render(true);
  assert.match(overview, /手动搜岗后.*按本次指令.*修改手动搜岗后的投递规则/s);
  assert.match(overview, /作息不明确可投.*修改条件不明确时的投递规则/s);
  const editor = await render();
  assert.equal((editor.match(/name="manual-apply"/g) || []).length, 3);
  assert.match(editor, /按本次指令.*只筛选，不投递.*符合条件直接投/s);
  assert.doesNotMatch(editor, /新账号乙|未选平台丙/);
  page.prefs.manualApply = 'skip';
  assert.equal(page.screeningInput, '{}');
  assert.equal(page.trialChanged, false);
  await page.review();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, './api/profile/preferences');
  assert.deepEqual(requests[0].body.preferences, { manualApply:'skip' });
});

test('直接投递在保存前显示授权范围，限已选择平台的已核实账号', async () => {
  const { page, render, requests } = fixture();
  page.prefs.manualApply = 'direct';
  const html = await render();
  assert.match(html, /保存并授权投递.*BOSS 直聘 · 示例甲、猎聘 · 新账号乙/s);
  assert.match(html, /主动.*中高匹配.*未知条件.*普通正式投递.*首次开聊.*额外信息授权.*定时计划/s);
  assert.match(html, /前程无忧.*账号未核实，暂不投递/s);
  assert.doesNotMatch(html, /未选平台丙/);
  page.prefs.platforms = ['51job'];
  assert.match(page.invalid()[1], /核实至少一个/);
  assert.equal(page.invalid(true), null);
  page.prefs.platforms = ['liepin'];
  assert.equal(page.manualGrantSummary, '猎聘 · 新账号乙');
  await page.review();
  assert.deepEqual(requests[0].body.preferences, { platforms:['liepin'], manualApply:'direct' });
  assert.equal(requests[0].body.versions.manualApply, 'account-version');
  assert.equal(page.dirty, false);
});

test('换号后显示未授权，修改其他偏好不会授权，主动勾选可重新保存 direct', async () => {
  const { page, render, requests } = fixture('direct');
  assert.equal(page.dirty, false);
  const overview = await render(true);
  assert.match(overview, /示例甲（已授权）.*新账号乙（未授权，暂不投递）/s);
  assert.match(await render(), /保存时授权以上已核实的新账号直接投递/);
  page.prefs.followupDays++;
  await page.review();
  assert.deepEqual(Object.keys(requests[0].body.preferences), ['followupDays']);
  page.reauthorizeManualApply = true;
  assert.equal(page.dirty, true);
  assert.equal(page.screeningInput, '{}');
  assert.match(await render(), /保存并授权投递/);
  await page.review();
  assert.deepEqual(requests[1].body.preferences, { manualApply:'direct' });
  assert.equal(requests[1].body.versions.manualApply, 'account-version');
  assert.equal(page.reauthorizeManualApply, false);
  assert.equal(page.dirty, false);
  assert.doesNotMatch(await render(), /新账号乙（未授权|保存时授权以上已核实/);
});
