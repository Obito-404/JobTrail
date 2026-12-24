import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { macLogin } from '../.agents/skills/jobtrail/scripts/os/macos.mjs';
import { dataDirectory, findTool } from '../.agents/skills/jobtrail/scripts/os/index.mjs';

test('平台默认目录与显式目录互不干扰，能找到 Node', () => {
  const expected = process.platform === 'win32' && process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'JobTrail') : join(homedir(), '.jobtrail');
  assert.equal(dataDirectory(), resolve(expected));
  assert.equal(dataDirectory('示例'), resolve('示例'));
  assert.ok(findTool('node'));
});

test('macOS 登录启动项只写入指定用户目录，保留中文和空格，支持更新和移除', t => {
  const home = mkdtempSync(join(tmpdir(), 'jobtrail-macos-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const entry = { id: 'a0b1', worker: '/Apps/A & B/worker.mjs', directory: '/Users/张三/<test>',
    tools: [null, join(home, 'custom-bin', 'codex')], enabled: true };
  const file = join(home, 'Library', 'LaunchAgents', 'local.jobtrail.worker.a0b1.plist');
  macLogin(entry, home);
  const xml = readFileSync(file, 'utf8');
  assert.ok(xml.includes('<string>/Apps/A &amp; B/worker.mjs</string>'));
  assert.ok(xml.includes('<string>/Users/张三/&lt;test&gt;</string>'));
  assert.ok(xml.includes('custom-bin'));
  assert.ok(xml.includes('<string>--login</string>'));
  assert.ok(xml.includes('<key>RunAtLoad</key><true/>'));
  assert.ok(!xml.includes('KeepAlive'));
  if (process.platform === 'darwin') execFileSync('/usr/bin/plutil', ['-lint', file]);
  macLogin({ ...entry, worker: '/new/worker.mjs' }, home);
  assert.ok(readFileSync(file, 'utf8').includes('/new/worker.mjs'));
  macLogin({ ...entry, enabled: false }, home);
  macLogin({ ...entry, enabled: false }, home);
  assert.equal(existsSync(file), false);
});
