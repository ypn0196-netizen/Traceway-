// Keep the desktop binary byte-identical to the one used by the isolated host tests.
// Rerun pnpm release and pnpm pack:desktop first if runtime code changed.
import fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { zipSync, unzipSync } from 'fflate';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'));
const release = resolve('release'),
  source = 'Traceway-source-' + version + '.zip',
  desktopZip = 'Traceway-DSH-Desktop-' + version + '.zip';
const desktop = 'dsh-plugin-traceway-' + version + '-desktop.2.tgz';
await fs.access(join(release, desktop));
const zip = unzipSync(await fs.readFile(join(release, source)));
const includes = [
  '.gitignore',
  '.prettierrc.json',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.json',
  'src',
  'extension',
  'plugin',
  'playground',
  'scripts',
  'tests',
  'README.md',
  '验证记录.md',
  'DSH开发辅助功能评估.md',
  'docs',
];
const rebuilt = {};
async function gather(f) {
  const s = await fs.lstat(f);
  if (s.isSymbolicLink()) return;
  if (s.isDirectory()) {
    for (const name of (await fs.readdir(f)).sort()) {
      if (['node_modules', '.run', '.traceway', 'dist', 'release'].includes(name)) continue;
      await gather(f + '/' + name);
    }
  } else if (s.isFile()) rebuilt['traceway/' + f] = await fs.readFile(f);
}
for (const f of includes) await gather(f);
assert(Object.keys(zip).every((k) => k in rebuilt));
const data = zipSync(rebuilt, { level: 7 });
const round = unzipSync(data);
for (const [key, v] of Object.entries(rebuilt)) assert.deepEqual(Buffer.from(round[key]), v);
const checks = async (files) =>
  (
    await Promise.all(
      files.map(
        async (f) =>
          createHash('sha256')
            .update(await fs.readFile(join(release, f)))
            .digest('hex') +
          '  ' +
          f,
      ),
    )
  ).join('\n') + '\n';
const previous = (await fs.readFile(join(release, 'SHA256SUMS.txt'), 'utf8'))
  .trim()
  .split('\n')
  .map((l) => l.split('  ')[1]);
assert.deepEqual(
  previous.sort(),
  [
    'traceway-extension-' + version + '.zip',
    source,
    'dsh-plugin-traceway-' + version + '.tgz',
    'Traceway-' + version + '.zip',
  ].sort(),
);
const desktopFiles = {
  [desktop]: await fs.readFile(join(release, desktop)),
  'SHA256SUMS.txt': Buffer.from(await checks([desktop])),
};
for (const f of [
  'docs/DSH原生流程画布.md',
  'docs/DSH使用指南.md',
  'docs/DSH对话内引用.png',
  'docs/DSH项目会话.png',
  'docs/DSH回传.png',
  ...(await fs.readdir('docs'))
    .filter((name) => name.startsWith('原生流程-') && name.endsWith('.png'))
    .map((name) => 'docs/' + name),
  'docs/聊天工具与专家协作.md',
  'docs/DSH聊天工具.png',
  'docs/DSH专家协作.png',
  'docs/DSH分工预览.png',
  '验证记录.md',
])
  desktopFiles[f] = await fs.readFile(f);
const desktopBuild = zipSync(desktopFiles, { level: 6 });
const copy = unzipSync(desktopBuild);
for (const [key, v] of Object.entries(desktopFiles)) assert.deepEqual(Buffer.from(copy[key]), v);
await fs.writeFile(join(release, source), data);
await fs.writeFile(join(release, desktopZip), desktopBuild);
await fs.writeFile(join(release, 'SHA256SUMS.txt'), await checks(previous));
await fs.writeFile(
  join(release, 'SHA256SUMS-' + version + '.txt'),
  await checks([desktop, desktopZip, ...previous]),
);
console.log(
  'Validated source files',
  Object.keys(rebuilt).length,
  'desktop guide and package',
  Object.keys(copy).length,
);
console.log(await checks([desktop, source, desktopZip]));
