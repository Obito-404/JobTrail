// Smoke-test the actual release layout, without touching the user's database or browser.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { unzipSync } from 'fflate';

const archive = readFileSync(new URL('../dist/JobTrail.zip', import.meta.url));
const modes = new Map();
const files = unzipSync(archive, { filter({ name, attrs }) {
  assert.ok(name.startsWith('JobTrail/'));
  assert.doesNotMatch(name, /(?:node_modules|\.sqlite|\/resumes\/|\/backups\/|\/index\.html$|\.pdf$|\/\.env)/i);
  modes.set(name, (attrs >>> 16) & 0o777);
  return true;
} });
const standalone = unzipSync(readFileSync(new URL('../dist/jobtrail-skill.zip', import.meta.url)));
const prefix = 'JobTrail/.agents/skills/jobtrail/';
const license = readFileSync(new URL('../LICENSE', import.meta.url), 'utf8');
assert.match(license, /Commons Clause.*License Condition v1\.0/);
assert.match(license, /Apache License\s+Version 2\.0, January 2004/);
assert.equal(Buffer.from(files['JobTrail/LICENSE']).toString(), license);
assert.equal(Buffer.from(standalone['jobtrail/LICENSE']).toString(), license);
assert.equal(JSON.parse(Buffer.from(files['JobTrail/package.json'])).license, 'SEE LICENSE IN LICENSE');
assert.equal(JSON.parse(Buffer.from(standalone['jobtrail/dashboard/package.json'])).license, 'SEE LICENSE IN ../LICENSE');
for (const asset of ['LICENSE-lucide.txt', 'noto-sans-sc/LICENSE.txt']) {
  const original = readFileSync(new URL('../dashboard/assets/' + asset, import.meta.url));
  assert.deepEqual(Buffer.from(standalone['jobtrail/dashboard/assets/' + asset]), original);
}
assert.ok(standalone['jobtrail/SKILL.md']);
for (const [, path] of Buffer.from(standalone['jobtrail/SKILL.md']).toString('utf8')
  .matchAll(/\]\((references\/[\w-]+\.md)(?:#[^)]*)?\)/g)) {
  assert.ok(standalone['jobtrail/' + path], '独立 Skill 缺少 ' + path);
}
const guide = Buffer.from(standalone['jobtrail/README.md']).toString('utf8');
for (const folder of ['.agents', '.codebuddy']) assert.ok(guide.includes(folder + '/skills/jobtrail/SKILL.md'));
const readme = Buffer.from(files['JobTrail/README.md']).toString('utf8');
for (const name of ['JobTrail.zip','jobtrail-skill.zip']) {
  assert.ok(readme.includes('https://github.com/Obito-404/JobTrail/releases/latest/download/' + name));
}
assert.ok(standalone['jobtrail/scripts/os/install-ego.sh']);
assert.equal(Object.keys(standalone).length, Object.keys(files).filter(name => name.startsWith(prefix)).length);
for (const [path, content] of Object.entries(standalone)) {
  assert.ok(path.startsWith('jobtrail/'));
  assert.deepEqual(content, files[prefix + path.slice('jobtrail/'.length)]);
}
const temp = mkdtempSync(join(tmpdir(), 'jobtrail-发布 测试-'));
const cwd = join(temp, 'JobTrail');
const skill = '.agents/skills/jobtrail';
const setup = [skill + '/scripts/setup.mjs', '--dashboard-only'];
const options = { cwd, windowsHide: true, stdio: 'inherit', timeout: 180000 };
try {
  for (const [name, bytes] of Object.entries(files)) {
    const target = resolve(temp, name);
    assert.ok(target.startsWith(cwd + sep));
    if (/\.(sh|command)$/.test(name)) {
      assert.equal(modes.get(name), 0o755);
      assert.ok(!bytes.includes(13));
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { mode: modes.get(name), flag: 'wx' });
  }
  for (const name of ['一键初始化', '打开投递看板']) {
    for (const ext of ['cmd', 'command']) assert.ok(existsSync(join(cwd, name + '.' + ext)));
  }
  const inspect = () => JSON.parse(execFileSync(process.execPath, [...setup, '--inspect'], {
    cwd, windowsHide: true, encoding: 'utf8',
  }));
  const before = inspect();
  assert.equal(before.status, 'needs_install');
  assert.deepEqual(before.missing, ['dashboard']);
  const check = spawnSync(process.execPath, [...setup, '--check-only'], { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(check.status, 1);
  assert.match(check.stderr, /看板依赖缺失/);
  assert.ok(!existsSync(join(cwd, skill, 'dashboard', 'node_modules')));
  execFileSync(process.execPath, [...setup, '--no-open'], options);
  assert.equal(inspect().status, 'ready');
  if (process.platform === 'darwin') {
    execFileSync(join(cwd, '打开投递看板.command'), ['--check-only'], options);
  } else if (process.platform === 'win32') {
    execFileSync('cmd.exe', ['/d','/c','打开投递看板.cmd','-CheckOnly'], { ...options, stdio: ['ignore','inherit','inherit'] });
  }
  execFileSync(process.execPath, ['--input-type=module','-e', `
    import { createDashboardServer } from './${skill}/dashboard/serve.mjs';
    import { clickReserved } from './${skill}/scripts/workflows/browser.mjs';
    import { once } from 'node:events';
    if (typeof clickReserved !== 'function') throw new Error('缺少受控发送接口');
    const server = createDashboardServer(process.argv[1], { execute: async () => {} });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      for (const route of ['/', '/api/health', '/api/dashboard', '/resume-document.mjs']) {
        const response = await fetch('http://127.0.0.1:' + server.address().port + route);
        if (!response.ok || !(await response.text()).length) throw new Error(route);
      }
    } finally { server.close(); }
  `, join(temp, 'data')], options);
  console.log('发布包检查通过。');
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 4 });
}
