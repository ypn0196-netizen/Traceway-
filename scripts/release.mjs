import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { zipSync } from 'fflate';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const output = path.resolve('release');
await mkdir(output, { recursive: true });
execFileSync(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' });
const products = [];
async function archive(filename, include, strip = '', prefix = '') {
  const files = {};
  async function collect(item) {
    const info = await stat(item);
    if (info.isDirectory()) {
      for (const entry of (await readdir(item, { withFileTypes: true })).sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        if (
          entry.name === 'node_modules' ||
          entry.name === '.run' ||
          entry.name === '.traceway' ||
          entry.isSymbolicLink()
        )
          continue;
        await collect(path.join(item, entry.name));
      }
    } else {
      const key = prefix + (strip ? path.relative(strip, item) : item).replaceAll('\\', '/');
      files[key] = await readFile(item);
    }
  }
  for (const item of include) await collect(item);
  if (strip === 'dist') {
    const name = 'dsh-plugin-traceway-' + version + '.tgz';
    files[prefix + name] = await readFile(path.join(output, name));
  }
  await writeFile(path.join(output, filename), zipSync(files, { level: 7 }));
  products.push(filename);
}
await archive('traceway-extension-' + version + '.zip', ['dist/extension'], 'dist/extension');
await archive(
  'Traceway-source-' + version + '.zip',
  [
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
    'docs',
  ],
  '',
  'traceway/',
);
const npm = process.env.npm_execpath;
if (npm && /[\\/]pnpm(?:\.cjs|\.mjs|\.js)$/.test(npm)) {
  execFileSync(process.execPath, [npm, 'pack', '--pack-destination', output], {
    cwd: path.resolve('dist'),
    windowsHide: true,
    stdio: 'inherit',
  });
} else {
  const args = ['pack', '--pack-destination', output, '--ignore-scripts'];
  const cli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (process.platform === 'win32')
    execFileSync(process.execPath, [cli, ...args], { cwd: 'dist', windowsHide: true, stdio: 'inherit' });
  else execFileSync('npm', args, { cwd: 'dist', stdio: 'inherit' });
}
products.push('dsh-plugin-traceway-' + version + '.tgz');
await archive('Traceway-' + version + '.zip', ['dist'], 'dist', 'Traceway/');
const sums = [];
for (const item of products) {
  const content = await readFile(path.join(output, item));
  sums.push(createHash('sha256').update(content).digest('hex') + '  ' + item);
  console.log(item + '   ' + (content.length / 1024 / 1024).toFixed(2) + ' MB');
}
await writeFile(path.join(output, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
