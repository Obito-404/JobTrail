import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync, strToU8 } from 'fflate';

const root = fileURLToPath(new URL('../', import.meta.url));
const skill = '.agents/skills/jobtrail';
const tracked = execFileSync('git', ['ls-files','-z','--',skill,'dashboard','docs/images'],
  { cwd: root, encoding: 'utf8' }).split('\0');
const allowed = [
  /^\.agents\/skills\/jobtrail\/(?:(?:SKILL|README)\.md|agents\/openai\.yaml|references\/[\w-]+\.md|scripts\/(?:[\w-]+\/)*[\w-]+\.mjs)$/,
  /^dashboard\/(?:[\w-]+\.(?:js|mjs|css)|index\.template\.html|package(?:-lock)?\.json|\.gitignore)$/,
  /^dashboard\/assets\/[\w/-]+\.(?:js|css|svg|woff|txt)$/,
  /^docs\/images\/(?:dashboard|jobs|progress|interviews|review|automation|automation-logs|preferences|resume)\.png$/,
];
// Never walk the working tree. Even ignored HTML snapshots can contain personal records.
const files = new Set([
  'README.md','LICENSE','.gitignore','package.json','一键初始化.cmd','打开投递看板.cmd','一键初始化.command','打开投递看板.command',
  ...['workflows/selected.mjs','workflows/search.mjs','application-scope.mjs','outbound.mjs']
    .map(name => skill + '/scripts/' + name),
  ...['setup.ps1','setup.sh','setup.mjs','os/windows.mjs','os/macos.mjs','os/index.mjs','os/install-ego.ps1','os/install-ego.sh']
    .map(name => skill + '/scripts/' + name),
  ...['setup','profile','dashboard','search','application','communication','commands','browser','schedule','architecture']
    .map(name => skill + '/references/' + name + '.md'),
  ...tracked.filter(path => allowed.some(rule => rule.test(path))),
]);
if (!files.has(skill + '/README.md') || !files.has(skill + '/scripts/jobs.mjs') || !files.has('dashboard/package-lock.json')) {
  throw new Error('请使用完整的 JobTrail Git 工作区打包。');
}
const entries = {};
for (const file of files) {
  const source = join(root, file);
  if (!lstatSync(source).isFile()) throw new Error('不是普通文件 ' + file);
  const target = file.startsWith('dashboard/') ? skill + '/' + file : file;
  const executable = /\.(command|sh)$/.test(file);
  let bytes = readFileSync(source);
  if (file === 'package.json') {
    const { name, private: isPrivate, license, engines, scripts: { setup, start, doctor } } = JSON.parse(bytes);
    bytes = strToU8(JSON.stringify({ name, private: isPrivate, license, engines, scripts: { setup, start, doctor } }, null, 2) + '\n');
  } else if (file === 'README.md') {
    bytes = strToU8(bytes.toString().replace('src="dashboard/', 'src="' + skill + '/dashboard/'));
  } else if (file.startsWith('dashboard/') && file.endsWith('.mjs')) {
    bytes = strToU8(bytes.toString().replaceAll('../' + skill + '/scripts/', '../scripts/'));
  } else if (executable || file.endsWith('.cmd')) {
    bytes = strToU8(bytes.toString().replace(/\r?\n/g, executable ? '\n' : '\r\n'));
  }
  entries['JobTrail/' + target] = [bytes, {
    os: 3, attrs: (executable ? 0o100755 : 0o100644) << 16,
    level: /\.(png|woff)$/.test(file) ? 0 : 6,
  }];
}
const dist = join(root, 'dist');
mkdirSync(dist, { recursive: true });
function archive(name, contents) {
  const output = join(dist, name);
  const temp = join(dist, randomUUID() + '.zip');
  try {
    writeFileSync(temp, zipSync(contents), { flag: 'wx' });
    renameSync(temp, output);
    console.log('已打包 ' + Object.keys(contents).length + ' 个文件到 ' + output);
  } finally { rmSync(temp, { force: true }); }
}
const prefix = 'JobTrail/' + skill + '/';
// Keep the combined license with the Skill even when copied out of the full release.
entries[prefix + 'LICENSE'] = entries['JobTrail/LICENSE'];
archive('JobTrail.zip', entries);
const standalone = Object.fromEntries(Object.entries(entries)
  .filter(([path]) => path.startsWith(prefix))
  .map(([path, entry]) => ['jobtrail/' + path.slice(prefix.length), entry]));
archive('jobtrail-skill.zip', standalone);
