import { build } from 'esbuild';
import { clientSource, clientNotices } from './chat-client.mjs';
import { cp, copyFile, mkdir, readFile, writeFile, access, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const desktop = process.argv.includes('--desktop');
if (desktop) await mkdir('release', { recursive: true });
const has = (p) =>
  access(p).then(
    () => true,
    () => false,
  );
const options = { bundle: true, minify: true, logLevel: 'warning', legalComments: 'eof', charset: 'utf8' };
await mkdir('dist/ui', { recursive: true });
await cp('playground', 'dist/playground', { recursive: true });
if (await has('docs')) await cp('docs', 'dist/docs', { recursive: true });
await cp('plugin', 'dist', { recursive: true });
await writeFile('dist/client.js', await clientSource());
// These two runtimes load worker/decoder modules relative to their original
// entries. Keep them as self-contained assets instead of resolving global tools.
for (const name of ['playwright-core', 'unpdf']) {
  await cp(await realpath('node_modules/' + name), 'dist/vendor/' + name, {
    recursive: true,
    filter: (p) => !p.split(/[\\/]/).slice(-1).includes('node_modules'),
  });
}
for (const file of ['index.html', 'mark.svg']) await copyFile('src/ui/' + file, 'dist/ui/' + file);
await copyFile('scripts/start.mjs', 'dist/start.mjs');
await copyFile('scripts/trace.mjs', 'dist/trace.mjs');
await copyFile('scripts/mcp.mjs', 'dist/mcp.mjs');
await copyFile('scripts/dsh.mjs', 'dist/dsh.mjs');
await copyFile('scripts/showcase.mjs', 'dist/showcase.mjs');
await writeFile(
  'dist/启动寻迹-DSH版.cmd',
  '@echo off\r\nsetlocal\r\ncd /d "%~dp0"\r\nnode dsh.mjs %*\r\nif errorlevel 1 pause\r\n',
);
await Promise.all([
  build({
    ...options,
    entryPoints: ['src/ui/app.tsx'],
    outfile: 'dist/ui/app.js',
    platform: 'browser',
    target: 'chrome116',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
  build({
    ...options,
    entryPoints: ['src/server/plugin.ts'],
    outfile: 'dist/core.mjs',
    platform: 'node',
    external: ['unpdf'],
    target: 'node20',
    format: 'esm',
    banner: {
      js: `import {createRequire as loadModule} from 'node:module';
import {fileURLToPath as filePath} from 'node:url';
import {dirname as parentDir} from 'node:path';
const require=loadModule(import.meta.url),__filename=filePath(import.meta.url),__dirname=parentDir(__filename);`,
    },
  }),
]);
if (await has('extension/manifest.json')) {
  await mkdir('dist/extension', { recursive: true });
  await cp('extension/icons', 'dist/extension/icons', { recursive: true });
  for (const file of ['manifest.json', 'popup.html', 'popup.css'])
    await copyFile('extension/' + file, 'dist/extension/' + file);
  await copyFile('src/ui/mark.svg', 'dist/extension/mark.svg');
  await build({
    ...options,
    entryPoints: [
      'extension/background.ts',
      'extension/relay.ts',
      'extension/traceway-probe.ts',
      'extension/popup.ts',
    ],
    outdir: 'dist/extension',
    platform: 'browser',
    format: 'iife',
    target: 'chrome116',
  });
}
const pkg = {
  name: 'dsh-plugin-traceway',
  version: desktop ? version + '-desktop.2' : version,
  description: desktop
    ? '寻迹 Traceway · 原生聊天、可编排流程画布、逐节点模型与测试证据'
    : '寻迹 Traceway · DSH 原生聊天、项目资料与流程预览',
  type: 'module',
  main: './core.mjs',
  exports: { '.': './core.mjs', './client': './client.js' },
  bin: { traceway: './start.mjs', 'traceway-log': './trace.mjs', 'traceway-mcp': './mcp.mjs' },
  engines: { node: '>=20' },
  files: [
    'core.mjs',
    'start.mjs',
    'trace.mjs',
    'mcp.mjs',
    'client.js',
    'cordis.patch.yml',
    'ui',
    'vendor',
    'playground',
    'extension',
    'docs',
    'README.md',
    'THIRD-PARTY.txt',
  ],
  dsh: {
    manifestVersion: 1,
    client: { platform: 'web', immediately: true, inject: ['@deepseek-ai/dsh-client-ui-conversation'] },
    bundle: { patch: './cordis.patch.yml' },
  },
};
await writeFile('dist/package.json', JSON.stringify(pkg, null, 2) + '\n');
await writeFile(
  'dist/启动寻迹.cmd',
  '@echo off\r\nsetlocal\r\ncd /d "%~dp0"\r\nnode start.mjs --open %*\r\nif errorlevel 1 pause\r\n',
);
if (await has('README.md')) await copyFile('README.md', 'dist/README.md');
if (await has('验证记录.md')) await copyFile('验证记录.md', 'dist/验证记录.md');
const licenses = [];
const resolveFromDOM = createRequire(createRequire(import.meta.url).resolve('react-dom'));
for (const mod of [
  'typescript',
  'react',
  'react-dom',
  'lucide-react',
  'scheduler',
  'csv-parse',
  'diff',
  'postgres',
  'yaml',
  'playwright-core',
  'unpdf',
  'semver',
]) {
  const file =
    mod === 'scheduler'
      ? join(dirname(resolveFromDOM.resolve('scheduler')), 'LICENSE')
      : 'node_modules/' + mod + '/' + (mod === 'typescript' ? 'LICENSE.txt' : 'LICENSE');
  const source =
    mod === 'postgres'
      ? 'node_modules/postgres/UNLICENSE'
      : (await has(file))
        ? file
        : (await has(file + '.md'))
          ? file + '.md'
          : file + '.txt';
  if (await has(source)) licenses.push(mod + '\n\n' + (await readFile(source, 'utf8')));
}
for (const [name, license] of [...clientNotices].sort(([a], [b]) => a.localeCompare(b)))
  licenses.push(name + '\n\n' + license);
await writeFile('dist/THIRD-PARTY.txt', licenses.join('\n\n'));
console.log('Traceway ' + pkg.version + ' · dist/ 已生成');
