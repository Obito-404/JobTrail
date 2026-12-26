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

test('旧的按本次指令和只筛选显示为同一选项，编辑其他偏好保留原值', async () => {
  for (const saved of ['ask','skip']) {
    const { page, render, requests } = fixture(saved);
    const html = await render();
    assert.equal((html.match(/name="manual-apply"/g) || []).length, 2);
    assert.match(html, /name="manual-apply"[^>]*checked[^>]*>只筛选，不投递.*符合条件直接投/s);
    assert.doesNotMatch(html, /按本次指令|新账号乙|未选平台丙/);
    assert.equal(page.dirty, false);
    page.prefs.manualApply = 'direct';
    page.prefs.manualApply = 'skip';
    assert.equal(page.dirty, false);
    page.prefs.followupDays++;
    await page.review();
    assert.deepEqual(Object.keys(requests[0].body.preferences), ['followupDays']);
    assert.equal(page.source.preferences.manualApply, saved);
  }
});

test('手动搜岗与未知条件分别显示和保存，关闭直投不触发筛选试算', async () => {
  const { page, render, requests } = fixture('direct');
  page.prefs.manualApply = 'skip';
  const overview = await render(true);
  assert.match(overview, /手动搜岗后.*只筛选，不投递.*修改手动搜岗后的投递规则/s);
  assert.match(overview, /作息不明确可投.*修改条件不明确时的投递规则/s);
  assert.equal(page.screeningInput, '{}');
  assert.equal(page.trialChanged, false);
  await page.review();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, './api/profile/preferences');
  assert.deepEqual(requests[0].body.preferences, { manualApply:'skip' });
});

test('直投资格缺项时总览和编辑页均显示暂停原因，保存前说明直投状态变化', async () => {
  const { page, render } = fixture('direct');
  page.prefs.locations = [];
  assert.match(await render(), /保存后会暂停手动搜岗直投，缺少工作地点/);
  page.source.manualApplyPausedReason = '缺少工作地点';
  page.source.preferences.locations = [];
  assert.equal(page.dirty, false);
  assert.match(await render(true), /直投暂停 · 缺少工作地点.*示例甲（已授权）/s);
  assert.match(await render(), /直投暂停 · 缺少工作地点.*补全岗位方向和工作地点/s);
  page.prefs.locations = ['上海'];
  const restored = await render();
  assert.match(restored, /保存后会恢复已授权账号的手动搜岗直投/);
  assert.doesNotMatch(restored, /直投暂停|保存并授权投递/);
  page.prefs.platforms = ['liepin'];
  assert.match(await render(true), /直投暂停 · 暂无已授权账号/);
  assert.doesNotMatch(await render(), /保存后会恢复/);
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

test('重新勾选曾授权的平台会在保存前提示恢复直投，新账号继续等待授权', async () => {
  const { page, render, requests } = fixture('direct');
  page.source.preferences.platforms = ['51job'];
  page.prefs.platforms = ['51job','liepin'];
  assert.doesNotMatch(await render(), /保存后会恢复手动搜岗直投/);
  page.prefs.platforms.push('boss');
  const html = await render();
  assert.match(html, /保存后会恢复手动搜岗直投　BOSS 直聘 · 示例甲</);
  assert.doesNotMatch(html, /保存并授权投递/);
  await page.review();
  assert.deepEqual(requests[0].body.preferences, {platforms:['51job','liepin','boss']});
});
